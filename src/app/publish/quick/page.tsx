"use client";

/**
 * « Ajout rapide » : filmer, mettre le prix, publier, passer au suivant, comme
 * dans l'application. Plusieurs photos, son, montage et variantes restent dans
 * la publication détaillée (/publish?mode=sell).
 */
import { useLeaveGuard, usePageBack } from "@/components/back-nav-context";
import { CategoryPicker } from "@/components/category-picker";
import { useI18n, type MessagePath } from "@/components/i18n-provider";
import { PageLoader } from "@/components/page-loader";
import { Input } from "@/components/ui/input";
import { mediaUploadToastMessage, uploadCompressedMedia } from "@/lib/compress-media";
import { isVideoUrl, mediaCoverUrl } from "@/lib/media";
import { parseCurrency, type AppCurrency } from "@/lib/money";
import { fetchMyShops } from "@/lib/my-shops";
import { notifyNewListing } from "@/lib/new-listing-events";
import { PRESET_SIZES } from "@/lib/product-options";
import { useRequireSession } from "@/lib/use-require-session";
import { cn } from "@/lib/utils";
import { Images, Loader2, Minus, Plus, Video } from "lucide-react";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { Suspense, useEffect, useRef, useState } from "react";
import { toast } from "sonner";

type Shop = { id: string; name: string; currency?: string };

const FEATURED = ["Vêtements", "Beauté", "Tech", "Maison"];
const CLOTHING_SIZES = PRESET_SIZES.filter((s) => ["XS", "S", "M", "L", "XL", "XXL", "Unique"].includes(s));
const SHOE_SIZES = PRESET_SIZES.filter((s) => /^\d+$/.test(s));

const LABEL = "text-[13px] font-semibold text-muted-foreground";
const FIELD = "h-12 rounded-xl border-border bg-muted";

const chip = (on: boolean) =>
  cn(
    "min-h-9 cursor-pointer rounded-full border px-3.5 text-[13px] font-semibold",
    on ? "border-[#FF6B00] bg-[#FF6B00]/15" : "border-border",
  );

/** Chiffres et au plus deux décimales. */
function sanitizePrice(raw: string) {
  const [whole, ...rest] = raw.replace(",", ".").replace(/[^\d.]/g, "").split(".");
  return rest.length ? `${whole}.${rest.join("").slice(0, 2)}` : whole;
}

function QuickPublish() {
  const router = useRouter();
  const { t } = useI18n();
  const { session, isPending, allowed } = useRequireSession();
  const linkedShopId = useSearchParams().get("shopId") ?? "";
  const [shops, setShops] = useState<Shop[] | null>(null);
  const [failed, setFailed] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const [shopId, setShopId] = useState(linkedShopId);
  const [currency, setCurrency] = useState<AppCurrency>("USD");
  const [urls, setUrls] = useState<string[]>([]);
  const [sending, setSending] = useState(false);
  const [title, setTitle] = useState("");
  const [price, setPrice] = useState("");
  const [category, setCategory] = useState("");
  const [allCategories, setAllCategories] = useState(false);
  const [sizes, setSizes] = useState<string[]>([]);
  const [quantity, setQuantity] = useState(1);
  const [busy, setBusy] = useState(false);
  const cameraRef = useRef<HTMLInputElement>(null);
  const galleryRef = useRef<HTMLInputElement>(null);

  usePageBack({ fallbackHref: "/publish" });
  useLeaveGuard({ dirty: Boolean(urls.length || title.trim() || price), busy: busy || sending });

  const userId = session?.user?.id;
  useEffect(() => {
    if (!userId) return;
    let alive = true;
    void fetchMyShops<{ shops?: Shop[]; mainShopId?: string | null }>().then(({ data }) => {
      if (!alive) return;
      if (!data?.shops) {
        setFailed(true);
        return;
      }
      // Pas encore de Business : sa création d'abord.
      if (!data.shops.length) {
        router.replace("/publish?mode=sell");
        return;
      }
      const list = data.shops;
      const picked =
        list.find((s) => s.id === linkedShopId) ?? list.find((s) => s.id === data.mainShopId) ?? list[0];
      setShops(list);
      setShopId(picked.id);
      setCurrency(parseCurrency(picked.currency));
    });
    return () => {
      alive = false;
    };
  }, [userId, linkedShopId, router, attempt]);

  if (failed) {
    return (
      <div className="px-5 py-16 text-center">
        <p className="text-muted-foreground">Tes Business sont indisponibles.</p>
        <button
          type="button"
          onClick={() => {
            setFailed(false);
            setAttempt((n) => n + 1);
          }}
          className="mt-4 h-10 cursor-pointer rounded-lg border border-border px-4 text-sm font-semibold"
        >
          Réessayer
        </button>
      </div>
    );
  }
  if (isPending || !allowed || !shops) return <PageLoader />;

  const shop = shops.find((s) => s.id === shopId) ?? shops[0];
  const chips = category && !FEATURED.includes(category) ? [category, ...FEATURED.slice(0, 3)] : FEATURED;
  const presets = category === "Vêtements" ? CLOTHING_SIZES : category === "Chaussures" ? SHOE_SIZES : null;
  const video = urls.find((url) => isVideoUrl(url));
  const photo = urls.find((url) => !isVideoUrl(url));

  function chooseCategory(next: string) {
    if (next !== category) setSizes([]);
    setCategory(next);
    setAllCategories(false);
  }

  async function send(input: HTMLInputElement) {
    const file = input.files?.[0];
    // Le même fichier peut être rechoisi après un échec.
    input.value = "";
    if (!file) return;
    setSending(true);
    try {
      const saved = await uploadCompressedMedia(file, "product");
      setUrls(saved.posterUrl ? [saved.posterUrl, saved.url] : [saved.url]);
    } catch (error) {
      toast.error(mediaUploadToastMessage(error, t));
    } finally {
      setSending(false);
    }
  }

  async function publish(another: boolean) {
    const priceCents = Math.round(parseFloat(price || "0") * 100);
    const problem = sending
      ? "Patiente : l’envoi n’est pas fini"
      : !urls.length
        ? "Ajoute la vidéo ou la photo"
        : title.trim().length < 2
          ? "Indique un titre"
          : !(priceCents >= 100)
            ? `Prix minimum 1 ${currency}`
            : !category
              ? "Choisis une catégorie"
              : null;
    if (problem) {
      toast.error(problem);
      return;
    }
    setBusy(true);
    try {
      const res = await fetch("/api/products", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          shopId: shop.id,
          title: title.trim(),
          priceCents,
          currency,
          quantity,
          category,
          images: urls,
          colors: [],
          sizes: presets ? sizes : [],
          status: "ACTIVE",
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
          shop?: { id: string; name: string; slug: string; logoUrl?: string | null; ownerUserId?: string | null };
        };
      };
      if (!res.ok) {
        toast.error(json.error ?? "Publication impossible");
        return;
      }
      const created = json.product;
      if (created?.id && created.shop) {
        notifyNewListing({
          id: created.id,
          title: created.title,
          priceCents: created.priceCents,
          currency: created.currency,
          createdAt: created.createdAt,
          cover: mediaCoverUrl(created.images ?? []),
          shop: {
            id: created.shop.id,
            name: created.shop.name,
            slug: created.shop.slug,
            logoUrl: created.shop.logoUrl ?? null,
            ownerUserId: created.shop.ownerUserId ?? null,
          },
        });
      }
      toast.success("Article publié");
      setUrls([]);
      setTitle("");
      setPrice("");
      setSizes([]);
      setQuantity(1);
      if (another) {
        // Marche sur téléphone ; sinon le bouton « Filmer » reste là.
        cameraRef.current?.click();
        return;
      }
      router.push(created?.id ? `/product/${created.id}` : "/");
    } catch {
      toast.error("Publication impossible — réessayez");
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="mx-auto flex w-full max-w-lg flex-col gap-3 px-5 pt-3 pb-8">
      <h1 className="font-heading text-xl font-bold">Nouveau produit</h1>

      {shops.length > 1 ? (
        <label className="flex flex-col gap-1.5">
          <span className={LABEL}>Publié chez</span>
          <select
            value={shop.id}
            onChange={(e) => {
              const next = shops.find((s) => s.id === e.target.value);
              setShopId(e.target.value);
              setCurrency(parseCurrency(next?.currency));
            }}
            className="h-12 rounded-xl border border-border bg-muted px-3 text-sm font-semibold"
          >
            {shops.map((s) => (
              <option key={s.id} value={s.id}>
                {s.name}
              </option>
            ))}
          </select>
        </label>
      ) : (
        <p className="rounded-lg bg-trust/10 px-3 py-2 text-xs font-semibold">Publié chez {shop.name}</p>
      )}

      <input
        ref={cameraRef}
        type="file"
        accept="video/*"
        capture="environment"
        className="sr-only"
        aria-label="Vidéo filmée"
        onChange={(e) => void send(e.target)}
      />
      <input
        ref={galleryRef}
        type="file"
        accept="image/*,video/*"
        className="sr-only"
        aria-label="Photo ou vidéo de la galerie"
        onChange={(e) => void send(e.target)}
      />

      <div className="flex gap-3">
        <div className="relative grid h-36 w-28 shrink-0 place-items-center overflow-hidden rounded-xl bg-muted">
          {photo ? (
            // eslint-disable-next-line @next/next/no-img-element
            <img src={photo} alt="" className="absolute inset-0 size-full object-cover" />
          ) : video ? (
            <video src={video} muted playsInline preload="metadata" className="absolute inset-0 size-full object-cover" />
          ) : (
            <Video aria-hidden className="size-7" />
          )}
          {sending ? (
            <span role="status" aria-label="Envoi en cours" className="absolute inset-0 grid place-items-center bg-black/50">
              <Loader2 aria-hidden className="size-6 animate-spin text-white" />
            </span>
          ) : null}
        </div>
        <div className="flex min-w-0 flex-1 flex-col justify-center gap-2">
          <p className="text-sm font-semibold">
            {video ? "Vidéo du produit" : photo ? "Photo du produit" : "Filme ton produit"}
          </p>
          <p className="text-xs leading-[17px] text-muted-foreground">
            {sending
              ? "Envoi en cours, patiente."
              : urls.length
                ? "Envoyée. Tu peux publier."
                : "Une courte vidéo (60 s au plus) ou une photo."}
          </p>
          <div className="flex flex-wrap gap-2">
            <button type="button" disabled={sending} onClick={() => cameraRef.current?.click()} className={cn(chip(false), "flex items-center gap-1.5 disabled:opacity-50")}>
              <Video aria-hidden className="size-4" />
              {video ? "Refilmer" : "Filmer"}
            </button>
            <button type="button" disabled={sending} onClick={() => galleryRef.current?.click()} className={cn(chip(false), "flex items-center gap-1.5 disabled:opacity-50")}>
              <Images aria-hidden className="size-4" />
              Galerie
            </button>
          </div>
        </div>
      </div>

      <label className="flex flex-col gap-1.5">
        <span className={LABEL}>Titre</span>
        <Input value={title} onChange={(e) => setTitle(e.target.value)} placeholder="Ex. Robe en wax, coupe droite" maxLength={120} className={FIELD} />
      </label>

      <div className="flex flex-col gap-1.5">
        <span className={LABEL}>Prix</span>
        <div className="flex gap-2">
          <Input
            value={price}
            onChange={(e) => setPrice(sanitizePrice(e.target.value))}
            inputMode="decimal"
            placeholder="0"
            aria-label="Prix"
            className={cn(FIELD, "min-w-0 flex-1 text-lg font-bold")}
          />
          <div className="flex overflow-hidden rounded-xl border border-border">
            {(["USD", "CDF", ...(currency === "KW" ? (["KW"] as const) : [])] as AppCurrency[]).map((item) => (
              <button
                key={item}
                type="button"
                aria-pressed={currency === item}
                aria-label={item}
                onClick={() => setCurrency(item)}
                className={cn("w-[52px] cursor-pointer text-[15px] font-bold", currency === item && "bg-[#00C853] text-[#03200E]")}
              >
                {item === "USD" ? "$" : item === "CDF" ? "FC" : "Kz"}
              </button>
            ))}
          </div>
        </div>
      </div>

      <div className="flex flex-col gap-1.5">
        <span className={LABEL}>Catégorie</span>
        <div className="flex flex-wrap gap-2">
          {chips.map((name) => (
            <button key={name} type="button" aria-pressed={category === name} onClick={() => chooseCategory(name)} className={chip(category === name)}>
              {t(`categories.${name}` as MessagePath)}
            </button>
          ))}
          <button type="button" aria-expanded={allCategories} onClick={() => setAllCategories((open) => !open)} className={cn(chip(false), "text-muted-foreground")}>
            Autres…
          </button>
        </div>
        {allCategories ? <CategoryPicker value={category} onChange={chooseCategory} /> : null}
      </div>

      {presets ? (
        <div className="flex flex-col gap-1.5">
          <span className={LABEL}>{category === "Chaussures" ? "Pointures" : "Tailles"}</span>
          <div className="flex flex-wrap gap-2">
            {presets.map((size) => (
              <button
                key={size}
                type="button"
                aria-pressed={sizes.includes(size)}
                onClick={() => setSizes((prev) => (prev.includes(size) ? prev.filter((s) => s !== size) : [...prev, size]))}
                className={chip(sizes.includes(size))}
              >
                {size}
              </button>
            ))}
          </div>
        </div>
      ) : null}

      <div className="flex items-center justify-between gap-3">
        <span className={LABEL}>Stock</span>
        <div className="flex items-center rounded-xl border border-border">
          <button type="button" aria-label="Retirer une pièce" onClick={() => setQuantity((n) => Math.max(1, n - 1))} className="grid size-11 cursor-pointer place-items-center">
            <Minus aria-hidden className="size-4" />
          </button>
          <span className="min-w-10 text-center font-bold">{quantity}</span>
          <button type="button" aria-label="Ajouter une pièce" onClick={() => setQuantity((n) => Math.min(9999, n + 1))} className="grid size-11 cursor-pointer place-items-center">
            <Plus aria-hidden className="size-4" />
          </button>
        </div>
      </div>

      <button
        type="button"
        disabled={busy}
        onClick={() => void publish(false)}
        className="mt-1 flex h-[52px] cursor-pointer items-center justify-center rounded-2xl bg-[#FF6B00] text-base font-extrabold text-[#1A0D03] disabled:opacity-60"
      >
        {busy ? <Loader2 aria-label="Publication en cours" className="size-5 animate-spin" /> : "Publier"}
      </button>
      <button type="button" disabled={busy} onClick={() => void publish(true)} className="h-9 cursor-pointer text-sm font-bold text-primary disabled:opacity-60">
        Publier et filmer le suivant
      </button>
      <Link href={`/publish?mode=sell&shopId=${encodeURIComponent(shop.id)}`} className="text-center text-xs text-muted-foreground">
        Plusieurs photos, son, montage : publication détaillée
      </Link>
    </div>
  );
}

export default function QuickPublishPage() {
  return (
    <Suspense fallback={<PageLoader />}>
      <QuickPublish />
    </Suspense>
  );
}
