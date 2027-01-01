"use client";

import { BackButton } from "@/components/back-button";
import { CategoryPicker } from "@/components/category-picker";
import { MediaThumb } from "@/components/media-thumb";
import { SELL_CARD, SELL_CTA, SellSteps } from "@/components/sell-steps";
import { useBackNav, useLeaveGuard, usePageBack } from "@/components/back-nav-context";
import { useI18n, type MessagePath } from "@/components/i18n-provider";
import { EMPTY_ADDRESS, type AddressState } from "@/components/kinshasa-address-form";
import { MediaUploader, type MediaUploaderHandle } from "@/components/media-uploader";
import { PublishStudio } from "@/components/publish-studio";
import { ProductMeasuresFields } from "@/components/product-measures-fields";
import { MyStorySheet } from "@/components/my-story-sheet";
import { PageLoader } from "@/components/page-loader";
import { myShopKinds, rememberMyShops } from "@/lib/business/shop-kind-memory";
import { loadingMyShop } from "@/lib/business/shop-words";
import {
    PublishMontage,
    type LocalMontageClip,
} from "@/components/publish-montage";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
    Sheet,
    SheetContent,
    SheetDescription,
    SheetHeader,
    SheetTitle,
} from "@/components/ui/sheet";
import { Textarea } from "@/components/ui/textarea";
import { NoShopNotice } from "@/components/no-shop-notice";
import { composeAddress } from "@/lib/address";
import { reverseGeocode } from "@/lib/browser-geolocation";
import {
    formatMeasures,
    measuresError,
    pickMeasures,
    type ProductMeasures,
} from "@/lib/product-measures";
import { APP_CURRENCIES, formatMoney, parseCurrency, type AppCurrency } from "@/lib/money";
import { isVideoUrl } from "@/lib/media";
import {
    LOCAL_SOUNDTRACK_ID,
    normalizeMotions,
} from "@/lib/montage";
import { notifyNewListing } from "@/lib/new-listing-events";
import { BED_SIZES, PRESET_COLORS, PRESET_SIZES, colorHex } from "@/lib/product-options";
import { isPublicUploadPath } from "@/lib/upload-url";
import { useAppConfig } from "@/lib/use-app-config";
import { useRequireSession } from "@/lib/use-require-session";
import { noShopReason, useWorkAccount } from "@/lib/use-work-account";
import { cn } from "@/lib/utils";
import { fetchMyShops } from "@/lib/my-shops";
import type { LucideIcon } from "lucide-react";
import {
    ArrowRight,
    Check,
    ChevronDown,
    Clapperboard,
    FileText,
    Minus,
    Palette,
    Pencil,
    Plus,
    Rocket,
    Search,
    ShieldCheck,
    ShoppingBag,
} from "lucide-react";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { Suspense, useEffect, useRef, useState } from "react";
import { toast } from "sonner";

const CLOTHING_SIZES = PRESET_SIZES.filter((s) =>
  ["XS", "S", "M", "L", "XL", "XXL", "Unique"].includes(s),
);
const SHOE_SIZES = PRESET_SIZES.filter((s) => /^\d+$/.test(s));
/** Catégories où une taille n'a pas de sens. */
const UNSIZED = ["Tech", "Aliment", "Beauté", "Parfum", "Savon", "Lotion", "Coiffure", "Santé", "Livres", "Gaming"];

/** Chiffres + au plus un point décimal (max 2 décimales). */
function sanitizePriceInput(raw: string) {
  const cleaned = raw.replace(/[^\d.]/g, "");
  const dot = cleaned.indexOf(".");
  if (dot === -1) return cleaned;
  const whole = cleaned.slice(0, dot);
  const fraction = cleaned
    .slice(dot + 1)
    .replace(/\./g, "")
    .slice(0, 2);
  return `${whole}.${fraction}`;
}

type Shop = {
  id: string;
  name: string;
  logoUrl?: string | null;
  currency?: string;
  lat?: number | null;
  lng?: number | null;
  owner?: { name: string } | null;
};

/* Surtitre du choix « Publier », champs et boutons ronds : comme l'app. */
const KICKER = "text-xs font-extrabold tracking-[1.2px] text-primary uppercase";
const SELL_LABEL = "text-xs font-bold text-muted-foreground";
const SELL_FIELD = "h-[52px] rounded-2xl border-border bg-muted";
const SELL_ROUND =
  "grid size-10 shrink-0 cursor-pointer place-items-center rounded-full border border-border bg-muted";

function PublishInner() {
  const router = useRouter();
  const nav = useBackNav();
  const searchParams = useSearchParams();
  const { t } = useI18n();
  const appConfig = useAppConfig();
  const { session, isPending, allowed } = useRequireSession();
  const { work, loading: workLoading } = useWorkAccount();
  const mode = searchParams.get("mode");
  const [step, setStep] = useState(1);
  const [shops, setShops] = useState<Shop[]>([]);
  const [shopsLoaded, setShopsLoaded] = useState(false);
  const linkedShopId = searchParams.get("shopId") ?? "";
  const [shopId, setShopId] = useState(linkedShopId);
  // Next garde la page en mémoire : « Publier » depuis une autre boutique doit
  // changer la boutique choisie, sinon l'article partirait dans la première.
  const [seenShopId, setSeenShopId] = useState(linkedShopId);
  if (linkedShopId !== seenShopId) {
    setSeenShopId(linkedShopId);
    if (linkedShopId) setShopId(linkedShopId);
  }
  const [title, setTitle] = useState("");
  const [images, setImages] = useState<string[]>([]);
  const [price, setPrice] = useState("");
  const [currency, setCurrency] = useState<AppCurrency>("USD");
  const [quantity, setQuantity] = useState("1");
  const [category, setCategory] = useState("");
  const [description, setDescription] = useState("");
  const [address, setAddress] = useState<AddressState>(EMPTY_ADDRESS);
  const [colors, setColors] = useState<string[]>([]);
  const [sizes, setSizes] = useState<string[]>([]);
  const [measures, setMeasures] = useState<ProductMeasures>({});
  const [soundtrackId, setSoundtrackId] = useState<string | null>(null);
  const [soundtrackStartMs, setSoundtrackStartMs] = useState(0);
  const [localClip, setLocalClip] = useState<LocalMontageClip | null>(null);
  const uploaderRef = useRef<MediaUploaderHandle>(null);
  const [montageOpen, setMontageOpen] = useState(false);
  const [storyOpen, setStoryOpen] = useState(false);
  const [imageMotions, setImageMotions] = useState<string[]>([]);
  const localClipRef = useRef<LocalMontageClip | null>(null);
  const [loading, setLoading] = useState(false);
  const [mediaBusy, setMediaBusy] = useState(false);

  function replaceLocalClip(next: LocalMontageClip | null) {
    const prev = localClipRef.current;
    if (prev?.audioUrl && prev.audioUrl !== next?.audioUrl) {
      URL.revokeObjectURL(prev.audioUrl);
    }
    localClipRef.current = next;
    setLocalClip(next);
  }

  useEffect(() => {
    return () => {
      const prev = localClipRef.current;
      if (prev?.audioUrl) URL.revokeObjectURL(prev.audioUrl);
    };
  }, []);

  // Chaque étape commence en haut, même si la précédente était défilée.
  const topRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (step > 1) topRef.current?.scrollIntoView({ block: "start" });
  }, [step]);

  usePageBack({
    onBack: step > 1 ? () => setStep((s) => s - 1) : undefined,
    fallbackHref: mode ? "/publish" : "/",
  });
  useLeaveGuard({
    dirty: Boolean(images.length || title.trim() || price || description.trim()),
    busy: loading,
  });

  useEffect(() => {
    async function load() {
      const { data } = await fetchMyShops<{ shops?: Shop[]; mainShopId?: string | null }>();
      rememberMyShops(session?.user?.id, data);
      const list = data?.shops ?? [];
      setShops(list);
      setShopsLoaded(true);
      const selected =
        list.find((s) => s.id === shopId) ?? list.find((s) => s.id === data?.mainShopId) ?? list[0] ?? null;
      if (selected && selected.id !== shopId) setShopId(selected.id);
      if (selected?.currency) setCurrency(parseCurrency(selected.currency));
      if (selected) void applyShopLocation(selected);
    }
    if (session) load();
  }, [session, shopId]);

  const activeShop = shops.find((s) => s.id === shopId) ?? shops[0] ?? null;

  async function applyShopLocation(shop: Shop) {
    const lat = shop.lat;
    const lng = shop.lng;
    if (typeof lat !== "number" || typeof lng !== "number") return;
    try {
      const geo = await reverseGeocode(lat, lng);
      setAddress({
        city: geo.city?.trim() || "",
        commune: geo.commune ?? "",
        quartier: geo.quartier ?? "",
        avenue: "",
        parcelle: "",
        lat,
        lng,
      });
    } catch {
      setAddress((prev) => ({ ...prev, lat, lng }));
    }
  }

  function toggleColor(name: string) {
    setColors((prev) =>
      prev.includes(name) ? prev.filter((c) => c !== name) : [...prev, name],
    );
  }

  function toggleSize(size: string) {
    setSizes((prev) =>
      prev.includes(size) ? prev.filter((s) => s !== size) : [...prev, size],
    );
  }

  if (isPending || !allowed || !session || workLoading) {
    return <PageLoader />;
  }
  if (mode === "sell" && !shopsLoaded) {
    return <PageLoader label={loadingMyShop(myShopKinds(session.user.id))} />;
  }
  // Livreur ou partenaire sans boutique : il achète, il ne vend pas.
  const noShop = shops.length === 0 ? noShopReason(work) : null;

  if (mode !== "sell") {
    return (
      <div className="tablet-grow mx-auto flex w-full max-w-lg flex-col gap-3.5 px-5 pt-6 pb-8">
        <div className="mb-1 flex flex-col gap-2">
          <p className={KICKER}>Publication</p>
          <h1 className="text-[26px] leading-8 font-extrabold">
            Que veux-tu publier ?
          </h1>
          <p className="text-sm leading-[22px] text-muted-foreground">
            {noShop
              ? "Demande ce que tu cherches : les vendeurs te répondent."
              : "Publie un article, ou demande ce que tu cherches — tout le monde voit les demandes."}
          </p>
        </div>
        {noShop ? null : (
          <ChoiceCard
            href="/publish?mode=sell"
            Icon={ShoppingBag}
            title={t("wanted.publishSell")}
            subtitle="Photos ou vidéos, son, prix — puis tu publies"
          />
        )}
        <ChoiceCard
          href="/wanted/new"
          Icon={Search}
          trust
          title={t("wanted.publishWanted")}
          subtitle="Budget, neuf ou occasion — les Business te répondent"
        />
      </div>
    );
  }

  if (noShop) return <NoShopNotice reason={noShop} />;
  // Attendre la liste : un vendeur peut garder une autre boutique ouverte.
  if (shopsLoaded && shops.length === 0 && work?.closedShopMessage) {
    return <NoShopNotice reason={work.closedShopMessage} closed />;
  }

  if (shops.length === 0) {
    return (
      <div className="px-5 py-16 text-center">
        <p className="text-muted-foreground">
          Créez d&apos;abord votre Business vendeur
        </p>
        <Link
          href="/onboarding"
          className="mt-4 inline-flex h-10 items-center justify-center rounded-lg bg-primary px-4 text-sm font-medium text-primary-foreground"
        >
          Devenir vendeur
        </Link>
      </div>
    );
  }

  async function saveProduct(as: "DRAFT" | "ACTIVE") {
    if (loading) return;
    if (mediaBusy) {
      toast.error("Patientez: upload média en cours");
      return;
    }
    const qty = Math.max(1, parseInt(quantity || "1", 10) || 1);
    setLoading(true);
    const priceCents = Math.round(parseFloat(price || "0") * 100);
    if (!priceCents || priceCents < 100) {
      setLoading(false);
      toast.error(`Prix minimum 1 ${currency}`);
      return;
    }
    if (!title.trim()) {
      setLoading(false);
      toast.error("Indiquez un titre");
      return;
    }
    if (!shopId) {
      setLoading(false);
      toast.error("Choisissez un Business");
      return;
    }
    const sanitizedImages = [
      ...new Set(images.map((u) => u.trim()).filter(Boolean)),
    ];
    if (sanitizedImages.length === 0) {
      setLoading(false);
      toast.error("Ajoutez au moins une image");
      return;
    }
    const hasInvalidMediaUrl = sanitizedImages.some(
      (url) => !isPublicUploadPath(url) && !url.includes("picsum.photos"),
    );
    if (hasInvalidMediaUrl) {
      setLoading(false);
      toast.error("Certains médias sont invalides. Réimportez-les.");
      return;
    }
    const location = composeAddress(address);
    const publishedTitle = title.trim();
    function resetPublishForm() {
      setStep(1);
      setTitle("");
      setImages([]);
      setPrice("");
      setQuantity("1");
      setCategory("");
      setDescription("");
      setAddress(EMPTY_ADDRESS);
      setColors([]);
      setSizes([]);
      setMeasures({});
      setSoundtrackId(null);
      setSoundtrackStartMs(0);
      replaceLocalClip(null);
      setImageMotions([]);
    }
    try {
      let publishedSoundtrackId = soundtrackId;
      let publishedStartMs = soundtrackId ? soundtrackStartMs : 0;
      if (soundtrackId === LOCAL_SOUNDTRACK_ID) {
        const clip = localClipRef.current;
        if (!clip) {
          setLoading(false);
          toast.error("Son temporaire introuvable — réimportez");
          return;
        }
        const form = new FormData();
        form.append("file", clip.file);
        form.append("startMs", String(soundtrackStartMs));
        form.append("title", clip.title);
        const clipRes = await fetch("/api/soundtracks", {
          method: "POST",
          body: form,
        });
        const clipJson = (await clipRes.json()) as {
          soundtrack?: { id: string };
          error?: string;
        };
        if (!clipRes.ok || !clipJson.soundtrack) {
          toast.error(clipJson.error ?? "Extrait audio impossible");
          return;
        }
        publishedSoundtrackId = clipJson.soundtrack.id;
        publishedStartMs = 0;
      }
      const res = await fetch("/api/products", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          shopId,
          title: publishedTitle,
          description,
          priceCents,
          currency,
          quantity: qty,
          category,
          images: sanitizedImages,
          colors,
          sizes,
          ...pickMeasures(measures),
          location,
          soundtrackId: publishedSoundtrackId,
          soundtrackStartMs: publishedStartMs,
          imageMotions: normalizeMotions(sanitizedImages.length, imageMotions),
          status: as,
        }),
      });
      const json = (await res.json()) as {
        error?: string;
        product?: {
          id: string;
          title: string;
          priceCents: number;
          currency?: string;
          createdAt?: string;
          images?: string[];
          shop?: {
            id: string;
            name: string;
            slug: string;
            logoUrl?: string | null;
            ownerUserId?: string | null;
          };
        };
      };
      if (!res.ok) {
        toast.error(json.error ?? "Enregistrement échoué");
        return;
      }
      if (as === "DRAFT") {
        toast.success("Brouillon enregistré", {
          description:
            "Votre annonce est sauvegardée. Publiez-la quand vous voulez depuis Mes produits.",
          duration: 5000,
        });
        resetPublishForm();
        router.refresh();
        return;
      }
      const created = json.product;
      if (created?.id && created.shop) {
        notifyNewListing({
          id: created.id,
          title: created.title,
          priceCents: created.priceCents,
          currency: created.currency,
          createdAt:
            typeof created.createdAt === "string"
              ? created.createdAt
              : undefined,
          cover: created.images?.[0] ?? null,
          shop: {
            id: created.shop.id,
            name: created.shop.name,
            slug: created.shop.slug,
            logoUrl: created.shop.logoUrl ?? null,
            ownerUserId: created.shop.ownerUserId ?? null,
          },
        });
      }
      toast.success("Publication réussie", {
        description: `« ${publishedTitle} » est maintenant visible pour les acheteurs sur Kuetu Shop.`,
        duration: 6000,
      });
      resetPublishForm();
      router.push("/");
    } catch {
      toast.error("Publication impossible — réessayez");
    } finally {
      setLoading(false);
    }
  }

  function changeImages(urls: string[]) {
    setImages(urls);
    setImageMotions(normalizeMotions(urls.length, imageMotions, appConfig.maxImages));
  }

  const hasMontageSound = Boolean(soundtrackId || localClip);

  const cover = images.find((url) => !isVideoUrl(url));
  const picked = colors.length + sizes.length;
  const shown = sizeGroups(category, sizes);

  function stepQuantity(delta: number) {
    const next = (Number.parseInt(quantity, 10) || 0) + delta;
    setQuantity(String(Math.max(1, Math.min(100_000, next))));
  }

  function continueToPublish() {
    const invalid = !title.trim()
      ? "Indiquez un titre"
      : !price
        ? "Indiquez un prix"
        : !category
          ? "Choisissez une catégorie"
          : measuresError(measures);
    if (invalid) toast.error(invalid);
    else setStep(3);
  }

  return (
    <div ref={topRef} className="sell-pane tablet-grow mx-auto flex w-full max-w-lg flex-col gap-3 px-4 pt-2 pb-6">
      {step > 1 ? (
        <>
          <div className="flex items-center">
            <BackButton inline fixed={false} onBack={() => setStep(step - 1)} fallbackHref="/publish" />
            <h1 className="flex-1 text-center text-lg font-extrabold">Vendre un article</h1>
            <span className="size-11 shrink-0" aria-hidden />
          </div>
          <SellSteps step={step === 3 ? 3 : 2} disabled={loading} onStep={setStep} />
        </>
      ) : null}

      {step === 1 && (
        <>
          <PublishStudio
            shops={shops}
            shopId={shopId}
            onShopId={(id) => {
              setShopId(id);
              const shop = shops.find((s) => s.id === id);
              if (shop?.currency) setCurrency(parseCurrency(shop.currency));
              if (shop) void applyShopLocation(shop);
            }}
            images={images}
            onImages={changeImages}
            max={appConfig.maxImages}
            busy={mediaBusy}
            hasSound={hasMontageSound}
            uploader={uploaderRef}
            onBack={() => nav?.goBack("/publish")}
            onMontage={() => {
              if (images.length === 0 || mediaBusy) {
                toast.message(t("montage.needMedia"));
                return;
              }
              setMontageOpen(true);
            }}
            onStory={() => {
              if (!shopId) {
                toast.message("Choisis d’abord un Business");
                return;
              }
              setStoryOpen(true);
            }}
            onNext={() => setStep(2)}
          >
            <MediaUploader
              ref={uploaderRef}
              urls={images}
              category={category}
              onChange={changeImages}
              max={appConfig.maxImages}
              onBusyChange={setMediaBusy}
            />
          </PublishStudio>

          <Sheet open={montageOpen} onOpenChange={setMontageOpen}>
            <SheetContent
              side="bottom"
              className="mx-auto max-h-[min(92dvh,44rem)] !max-w-[34rem] gap-0 overflow-hidden rounded-t-3xl bg-surface p-0"
            >
              <SheetHeader className="border-b border-border px-4 pt-3 pb-2.5">
                <SheetTitle className="flex items-center gap-2">
                  <span className="grid size-8 place-items-center rounded-lg bg-primary/12 text-primary">
                    <Clapperboard className="size-4" strokeWidth={1.75} />
                  </span>
                  {t("montage.title")}
                </SheetTitle>
                <SheetDescription className="sr-only">
                  {t("montage.openHint")}
                </SheetDescription>
              </SheetHeader>
              <div className="overflow-y-auto overscroll-contain px-4 py-3 pb-[max(1rem,env(safe-area-inset-bottom))]">
                <PublishMontage
                  plain
                  images={images}
                  onImagesChange={setImages}
                  soundtrackId={soundtrackId}
                  onSoundtrackId={(id) => {
                    setSoundtrackId(id);
                    setSoundtrackStartMs(0);
                  }}
                  soundtrackStartMs={soundtrackStartMs}
                  onSoundtrackStartMs={setSoundtrackStartMs}
                  localClip={localClip}
                  onLocalClip={replaceLocalClip}
                  imageMotions={imageMotions}
                  onImageMotions={setImageMotions}
                  productTitle={title}
                  shopId={activeShop?.id}
                  shopLogoUrl={activeShop?.logoUrl ?? null}
                  priceCents={
                    Number.parseFloat(price) > 0
                      ? Math.round(Number.parseFloat(price) * 100)
                      : undefined
                  }
                  currency={currency}
                />
                <Button
                  type="button"
                  className="mt-4 h-11 w-full font-semibold"
                  onClick={() => setMontageOpen(false)}
                >
                  {t("montage.done")}
                </Button>
              </div>
            </SheetContent>
          </Sheet>

          {activeShop ? (
            <MyStorySheet
              open={storyOpen}
              onClose={() => setStoryOpen(false)}
              shopId={activeShop.id}
              shopName={activeShop.name}
              shopLogoUrl={activeShop.logoUrl ?? null}
              media={images}
              mediaBusy={mediaBusy}
            />
          ) : null}
        </>
      )}

      {step === 2 && (
        <>
          <section className={SELL_CARD}>
            <h2 className="text-[17px] font-extrabold">Ton article</h2>
            <div className="flex gap-2 overflow-x-auto">
              {images.map((url, index) => (
                <MediaThumb
                  key={`${url}-${index}`}
                  src={url}
                  className="size-16 shrink-0 rounded-[14px] object-cover"
                />
              ))}
              <button
                type="button"
                onClick={() => setStep(1)}
                aria-label="Modifier les photos"
                className="flex size-16 shrink-0 cursor-pointer flex-col items-center justify-center gap-0.5 rounded-[14px] border border-dashed border-[#FF5A1F] bg-muted"
              >
                <Pencil className="size-4 text-[#FF5A1F]" aria-hidden />
                <span className="text-[10px] font-extrabold">Modifier</span>
              </button>
            </div>

            <Label htmlFor="sell-title" className={SELL_LABEL}>
              {t("publish.titleProduct")}
            </Label>
            <Input
              id="sell-title"
              value={title}
              onChange={(e) => setTitle(e.target.value)}
              placeholder="Nom d'article ou produit"
              className={SELL_FIELD}
            />

            <p className={SELL_LABEL}>Prix</p>
            <div className="flex h-[52px] items-center gap-1.5 rounded-2xl border border-border bg-muted pr-2 transition focus-within:border-[#FF5A1F]">
              <input
                type="text"
                inputMode="decimal"
                autoComplete="off"
                value={price}
                onChange={(e) => setPrice(sanitizePriceInput(e.target.value))}
                onPaste={(e) => {
                  e.preventDefault();
                  setPrice(sanitizePriceInput(e.clipboardData.getData("text")));
                }}
                placeholder="Prix"
                aria-label="Prix"
                className="h-full min-w-0 flex-1 bg-transparent px-3.5 font-heading text-[22px] font-extrabold outline-none"
              />
              {APP_CURRENCIES.map((code) => (
                <button
                  key={code}
                  type="button"
                  aria-pressed={code === currency}
                  onClick={() => {
                    if (code === currency) return;
                    setCurrency(code);
                    setPrice("");
                  }}
                  className={cn(
                    "h-9 min-w-12 shrink-0 cursor-pointer rounded-full px-2.5 text-xs font-extrabold transition",
                    code === currency ? "bg-[#FF5A1F] text-white" : "text-muted-foreground",
                  )}
                >
                  {code}
                </button>
              ))}
            </div>

            <div className="flex items-center gap-2">
              <p className={cn(SELL_LABEL, "flex-1")}>Quantité en stock</p>
              <button type="button" onClick={() => stepQuantity(-1)} aria-label="Retirer un exemplaire" className={SELL_ROUND}>
                <Minus className="size-4" aria-hidden />
              </button>
              <input
                type="number"
                min="1"
                value={quantity}
                onChange={(e) => setQuantity(e.target.value)}
                aria-label="Quantité"
                className="h-10 w-16 rounded-[14px] border border-border bg-muted text-center text-base font-extrabold outline-none [appearance:textfield] focus:border-[#FF5A1F] [&::-webkit-inner-spin-button]:appearance-none"
              />
              <button type="button" onClick={() => stepQuantity(1)} aria-label="Ajouter un exemplaire" className={SELL_ROUND}>
                <Plus className="size-4" aria-hidden />
              </button>
            </div>
          </section>

          <section className={SELL_CARD}>
            <div className="flex items-center gap-2">
              <h2 className="flex-1 text-[17px] font-extrabold">{t("publish.category")}</h2>
              <span className={cn("text-xs font-extrabold", category ? "text-trust" : "text-[#FF5A1F]")}>
                {category ? t(`categories.${category}` as MessagePath) : "Obligatoire"}
              </span>
            </div>
            <CategoryPicker value={category} onChange={setCategory} />
          </section>

          <section className={SELL_CARD}>
            <h2 className="text-[17px] font-extrabold">Détails (facultatif)</h2>
            <Textarea
              value={description}
              onChange={(e) => setDescription(e.target.value)}
              placeholder="Confort, style et élégance"
              aria-label="Description"
              className="min-h-[84px] rounded-2xl border-border bg-muted"
            />

            <details
              className={cn(
                "group overflow-hidden rounded-2xl border bg-muted",
                picked > 0 ? "border-[#FF5A1F]" : "border-border",
              )}
            >
              <summary className="flex min-h-12 cursor-pointer list-none items-center gap-2.5 px-3.5 marker:content-none [&::-webkit-details-marker]:hidden">
                <Palette className="size-5 text-[#FF5A1F]" aria-hidden />
                <span className="min-w-0 flex-1 text-[13.5px] font-extrabold">
                  {shown.clothing || shown.shoes || shown.bed ? "Couleurs et tailles" : t("publish.colors")}
                  {picked > 0 ? ` · ${picked}` : ""}
                </span>
                <ChevronDown className="size-4 shrink-0 text-muted-foreground transition group-open:rotate-180" aria-hidden />
              </summary>
              <div className="space-y-3 border-t border-border px-3 py-3">
                <div className="grid grid-cols-4 gap-2">
                  {PRESET_COLORS.map((c) => {
                    const selected = colors.includes(c.name);
                    return (
                      <button
                        key={c.name}
                        type="button"
                        aria-pressed={selected}
                        onClick={() => toggleColor(c.name)}
                        className={cn(
                          "flex cursor-pointer flex-col items-center gap-1.5 rounded-2xl border bg-card p-2",
                          selected ? "border-[#FF5A1F] bg-[#FF5A1F]/15" : "border-border",
                        )}
                      >
                        <span
                          className="grid size-7 place-items-center rounded-full border border-black/15 dark:border-white/15"
                          style={{ backgroundColor: colorHex(c.name) }}
                        >
                          {selected ? <Check className="size-3.5 text-white drop-shadow" strokeWidth={3} aria-hidden /> : null}
                        </span>
                        <span className="text-[10px] font-bold">{c.name}</span>
                      </button>
                    );
                  })}
                </div>
                {[
                  { label: t("publish.sizesClothing"), list: CLOTHING_SIZES, visible: shown.clothing },
                  { label: t("publish.sizesShoes"), list: SHOE_SIZES, visible: shown.shoes },
                  { label: t("publish.sizesBed"), list: [...BED_SIZES], visible: shown.bed },
                ]
                  .filter((group) => group.visible)
                  .map((group) => (
                    <div key={group.label} className="space-y-2">
                      <p className={SELL_LABEL}>{group.label}</p>
                      <div className="flex flex-wrap gap-2">
                        {group.list.map((size) => {
                          const selected = sizes.includes(size);
                          return (
                            <button
                              key={size}
                              type="button"
                              aria-pressed={selected}
                              onClick={() => toggleSize(size)}
                              className={cn(
                                "cursor-pointer rounded-full border px-3 py-2 text-xs font-bold",
                                selected ? "border-[#FF5A1F] bg-[#FF5A1F]/15" : "border-border bg-card text-muted-foreground",
                              )}
                            >
                              {size.replace(" cm", "")}
                            </button>
                          );
                        })}
                      </div>
                    </div>
                  ))}
              </div>
            </details>

            <ProductMeasuresFields
              value={measures}
              onChange={(changed) => setMeasures((prev) => ({ ...prev, ...changed }))}
            />
            <p className="text-xs text-muted-foreground">
              Localisation Business · {composeAddress(address) || "Position du Business"}
            </p>
          </section>

          <button type="button" onClick={continueToPublish} className={SELL_CTA}>
            Continuer
            <ArrowRight className="size-[18px]" aria-hidden />
          </button>
        </>
      )}

      {step === 3 && (
        <>
          <section className="overflow-hidden rounded-[22px] border border-border bg-card">
            {cover ? (
              // eslint-disable-next-line @next/next/no-img-element
              <img src={cover} alt="" className="h-[300px] w-full bg-muted object-contain" />
            ) : null}
            <div className="space-y-2 p-3.5">
              <p className="text-xs font-bold text-trust">{activeShop?.name}</p>
              <p className="text-xl font-extrabold">{title.trim() || "Sans titre"}</p>
              <p className="font-heading text-2xl font-extrabold text-[#FF5A1F]">
                {formatMoney(Math.round(Number.parseFloat(price || "0") * 100), currency)}
              </p>
              <div className="flex flex-wrap gap-2">
                {[
                  t(`categories.${category}` as MessagePath),
                  `Stock ${quantity}`,
                  `${images.length} média${images.length > 1 ? "s" : ""}`,
                  ...(hasMontageSound ? ["Avec son"] : []),
                ].map((tag) => (
                  <span key={tag} className="rounded-full bg-muted px-2.5 py-1 text-[11.5px] font-bold">
                    {tag}
                  </span>
                ))}
              </div>
              {composeAddress(address) ? (
                <p className="text-xs text-muted-foreground">{composeAddress(address)}</p>
              ) : null}
              {colors.length > 0 && (
                <div className="flex flex-wrap gap-1.5">
                  {colors.map((c) => (
                    <span
                      key={c}
                      className="size-5 rounded-full border border-black/15 dark:border-white/20"
                      style={{ backgroundColor: colorHex(c) }}
                      title={c}
                    />
                  ))}
                </div>
              )}
              {sizes.length > 0 && (
                <p className="text-xs text-muted-foreground">Tailles : {sizes.join(", ")}</p>
              )}
              {formatMeasures(measures) && (
                <p className="text-xs text-muted-foreground">
                  Poids et dimensions : {formatMeasures(measures)}
                </p>
              )}
              {description.trim() && <p className="text-sm leading-5">{description.trim()}</p>}
            </div>
          </section>

          <div className="flex items-start gap-2 rounded-[14px] bg-trust/15 p-3 text-xs leading-[17px]">
            <ShieldCheck className="size-4 shrink-0 text-trust" aria-hidden />
            <p>Tu vends en vidéo. L&apos;argent de l&apos;acheteur est bloqué jusqu&apos;à la réception.</p>
          </div>

          <button
            type="button"
            className={SELL_CTA}
            disabled={loading || mediaBusy}
            onClick={() => saveProduct("ACTIVE")}
          >
            <Rocket className="size-[18px]" aria-hidden />
            {loading ? "Publication…" : "Publier maintenant"}
          </button>
          <button
            type="button"
            disabled={loading || mediaBusy}
            onClick={() => saveProduct("DRAFT")}
            className="flex h-[50px] w-full cursor-pointer items-center justify-center gap-2 rounded-full border border-border bg-card text-sm font-extrabold disabled:cursor-default disabled:opacity-45"
          >
            <FileText className="size-[18px]" aria-hidden />
            Enregistrer en brouillon
          </button>
        </>
      )}
    </div>
  );
}

/** Tailles utiles à la catégorie ; une taille déjà cochée reste visible. */
function sizeGroups(category: string, picked: string[]) {
  const unsized = UNSIZED.includes(category);
  return {
    clothing:
      (!unsized && category !== "Chaussures") || picked.some((s) => CLOTHING_SIZES.includes(s as never)),
    shoes: (!unsized && category !== "Vêtements") || picked.some((s) => SHOE_SIZES.includes(s as never)),
    bed: !category || category === "Maison" || picked.some((s) => (BED_SIZES as readonly string[]).includes(s)),
  };
}

function ChoiceCard({
  href,
  Icon,
  title,
  subtitle,
  trust = false,
}: {
  href: string;
  Icon: LucideIcon;
  title: string;
  subtitle: string;
  trust?: boolean;
}) {
  const tint = trust ? "bg-trust/15 text-trust" : "bg-primary/15 text-primary";
  return (
    <Link
      href={href}
      className="flex min-h-[76px] items-center gap-3.5 rounded-[20px] border border-border bg-card p-4 no-underline transition active:scale-[0.98]"
    >
      <span className={cn("grid size-[52px] shrink-0 place-items-center rounded-2xl", tint)}>
        <Icon aria-hidden className="size-6" />
      </span>
      <span className="min-w-0 flex-1">
        <span className="block text-lg font-extrabold text-foreground">{title}</span>
        <span className="mt-1 block text-[13px] leading-[18px] text-muted-foreground">
          {subtitle}
        </span>
      </span>
      <span className={cn("grid size-8 shrink-0 place-items-center rounded-full", tint)}>
        <ArrowRight aria-hidden className="size-4" />
      </span>
    </Link>
  );
}

export default function PublishPage() {
  return (
    <Suspense fallback={<PageLoader />}>
      <PublishInner />
    </Suspense>
  );
}
