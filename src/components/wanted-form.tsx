"use client";

import { useRef, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import {
  ArrowRight,
  ChevronLeft,
  ImagePlus,
  Loader2,
  Plus,
  RefreshCw,
  Search,
  ShieldCheck,
  Store,
  Trash2,
  X,
} from "lucide-react";
import { toast } from "sonner";
import { authClient } from "@/lib/auth-client";
import { CATEGORIES } from "@/lib/categories";
import { askConfirm } from "@/lib/confirm";
import { fetchJson } from "@/lib/fetch-json";
import { WANTED_BATCH_MAX, WANTED_QUANTITY_MAX } from "@/lib/wanted";
import { clearWantedCaches } from "@/lib/wanted-list-events";
import { useI18n } from "@/components/i18n-provider";
import { useLeaveGuard, usePageBack } from "@/components/back-nav-context";
import {
  MediaUploader,
  type MediaUploaderHandle,
} from "@/components/media-uploader";
import { MediaThumb } from "@/components/media-thumb";
import {
  EMPTY_ADDRESS,
  KinshasaAddressForm,
  type AddressState,
} from "@/components/kinshasa-address-form";
import { cn } from "@/lib/utils";

type Condition = "NEW_SHOP" | "USED" | "";

/** Mêmes 3 étapes que « Je cherche » dans l'app (`WantedFlow`). */
const STEPS = ["Besoin", "Budget", "Lieu"];
const CARD = "flex flex-col gap-2.5 rounded-[20px] border border-border bg-card p-3.5";
const LABEL = "text-xs font-bold text-muted-foreground";
const FIELD =
  "w-full rounded-[14px] border border-border bg-background px-3.5 py-3 text-base outline-none placeholder:text-muted-foreground focus:border-primary";

type ProductDraft = {
  key: string;
  title: string;
  description: string;
  images: string[];
  category: string;
  budget: string;
  condition: Condition;
  /** Vide : non précisée. */
  quantity: string;
};

/** Demande à corriger, telle que l'API la donne à son auteur. */
export type WantedEdit = {
  id: string;
  title: string;
  description: string | null;
  images: string[];
  category: string;
  budgetCents: number;
  condition: "NEW_SHOP" | "USED";
  quantity: number | null;
  city: string;
  commune: string | null;
  quartier?: string | null;
  avenue?: string | null;
};

function emptyDraft(): ProductDraft {
  return {
    key: crypto.randomUUID(),
    title: "",
    description: "",
    images: [],
    category: "Tech",
    budget: "",
    condition: "",
    quantity: "",
  };
}

function draftOf(edit: WantedEdit): ProductDraft {
  return {
    key: edit.id,
    title: edit.title,
    description: edit.description ?? "",
    images: edit.images,
    category: edit.category,
    budget: String(edit.budgetCents / 100),
    condition: edit.condition,
    quantity: edit.quantity ? String(edit.quantity) : "",
  };
}

/** Formulaire « Je cherche » : nouvelle demande, ou correction avec `edit`. */
export function WantedForm({ edit }: { edit?: WantedEdit }) {
  const router = useRouter();
  const { t } = useI18n();
  const { data: session } = authClient.useSession();
  const [products, setProducts] = useState<ProductDraft[]>(() => [
    edit ? draftOf(edit) : emptyDraft(),
  ]);
  const [address, setAddress] = useState<AddressState>(() =>
    edit
      ? {
          ...EMPTY_ADDRESS,
          city: edit.city,
          commune: edit.commune ?? "",
          quartier: edit.quartier ?? "",
          avenue: edit.avenue ?? "",
        }
      : EMPTY_ADDRESS,
  );
  const [loading, setLoading] = useState(false);
  const [step, setStep] = useState(0);
  /** Produit en cours de saisie (plusieurs demandes possibles). */
  const [current, setCurrent] = useState(0);
  const [mediaBusy, setMediaBusy] = useState(false);
  const uploader = useRef<MediaUploaderHandle>(null);

  usePageBack({
    onBack: step > 0 ? () => setStep((value) => value - 1) : undefined,
    fallbackHref: edit ? `/wanted/${edit.id}` : "/publish",
  });
  useLeaveGuard({
    dirty: products.some((p) => p.title.trim() || p.description.trim() || p.budget || p.images.length),
    busy: loading,
  });

  function patch(key: string, next: Partial<ProductDraft>) {
    setProducts((prev) =>
      prev.map((p) => (p.key === key ? { ...p, ...next } : p)),
    );
  }

  if (!session) {
    return (
      <div className="px-5 py-16 text-center">
        <p className="text-muted-foreground">{t("wanted.guestHint")}</p>
        <Link
          href="/auth/login"
          className="mt-4 inline-flex h-10 items-center justify-center rounded-lg bg-primary px-4 text-sm font-medium text-primary-foreground"
        >
          {t("auth.login")}
        </Link>
      </div>
    );
  }

  async function submit() {
    if (loading) return;
    const items: {
      title: string;
      description: string | null;
      images: string[];
      category: string;
      budgetCents: number;
      condition: "NEW_SHOP" | "USED";
      quantity: number | null;
    }[] = [];

    for (let i = 0; i < products.length; i++) {
      const p = products[i]!;
      const budgetCents = Math.round(parseFloat(p.budget || "0") * 100);
      if (p.title.trim().length < 2) {
        toast.error(`${t("wanted.productN")} ${i + 1} : indiquez un titre`);
        return;
      }
      if (!p.condition) {
        toast.error(
          `${t("wanted.productN")} ${i + 1} : neuf / magasin ou occasion`,
        );
        return;
      }
      if (!budgetCents || budgetCents < 100) {
        toast.error(`${t("wanted.productN")} ${i + 1} : budget minimum 1$`);
        return;
      }
      items.push({
        title: p.title.trim(),
        description: p.description.trim() || null,
        images: p.images,
        category: p.category,
        budgetCents,
        condition: p.condition,
        quantity: Number(p.quantity) || null,
      });
    }

    if (!address.city.trim()) {
      toast.error("Choisissez votre ville");
      return;
    }
    const place = {
      city: address.city,
      commune: address.commune || null,
      quartier: address.quartier || null,
      avenue: address.avenue || null,
    };
    setLoading(true);
    if (edit) {
      const { res, data } = await fetchJson<{ error?: string }>(`/api/wanted/${edit.id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ ...items[0], ...place }),
      });
      setLoading(false);
      if (!res.ok) {
        toast.error(data?.error ?? "Modification impossible");
        return;
      }
      clearWantedCaches();
      toast.success("Demande modifiée");
      router.replace(`/wanted/${edit.id}`);
      return;
    }
    const { res, data } = await fetchJson<{
      request?: { id: string };
      requests?: { id: string }[];
      error?: string;
    }>("/api/wanted", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ items, ...place }),
    });
    setLoading(false);
    if (!res.ok || !data?.request) {
      toast.error(data?.error ?? "Publication impossible");
      return;
    }
    const n = data.requests?.length ?? 1;
    toast.success(
      n > 1
        ? `${n} demandes visibles pour tout le monde`
        : "Demande visible pour tout le monde",
    );
    clearWantedCaches();
    router.push(`/wanted/${data.request.id}`);
  }

  const item = products[current] ?? products[0]!;

  function nextStep() {
    if (step === 0 && item.title.trim().length < 2) {
      toast.error("Indique ce que tu recherches");
      return;
    }
    if (step === 1) {
      if (!item.condition) {
        toast.error("Choisis l’état souhaité");
        return;
      }
      if (!(Math.round(parseFloat(item.budget || "0") * 100) >= 100)) {
        toast.error("Indique un budget minimum de 1 $");
        return;
      }
    }
    setStep((value) => Math.min(2, value + 1));
    window.scrollTo({ top: 0 });
  }

  function addProduct() {
    setCurrent(products.length);
    setProducts((prev) => [...prev, emptyDraft()]);
    setStep(0);
  }

  async function removeProduct(key: string) {
    if (!(await askConfirm({ title: "Retirer cet article ?", confirmLabel: "Retirer" }))) return;
    setProducts((prev) => prev.filter((x) => x.key !== key));
    setCurrent(0);
  }

  return (
    <div className="tablet-grow mx-auto flex w-full max-w-lg flex-col gap-3 px-5 pb-8">
      <h1 className="text-[26px] leading-8 font-extrabold">
        {edit ? "Modifier ma demande" : t("wanted.title")}
      </h1>

      <ol className="mb-1 flex">
        {STEPS.map((label, index) => (
          <li key={label} aria-current={index === step ? "step" : undefined} className="flex flex-1 flex-col items-center gap-[5px]">
            <span
              className={cn(
                "grid size-[30px] place-items-center rounded-full border text-xs font-extrabold",
                index <= step ? "border-primary bg-primary text-primary-foreground" : "border-border bg-card text-muted-foreground",
              )}
            >
              {index + 1}
            </span>
            <span className={cn("text-[11px] font-bold", index > step && "text-muted-foreground")}>{label}</span>
          </li>
        ))}
      </ol>
      <div className="-mt-1 h-1 overflow-hidden rounded-full bg-muted">
        <div className="h-full rounded-full bg-primary transition-all" style={{ width: `${((step + 1) / 3) * 100}%` }} />
      </div>

      {step === 0 ? (
        <section className={CARD}>
          <h2 className="font-extrabold">Que recherches-tu ?</h2>
          <p className="text-sm leading-5 text-muted-foreground">
            Un titre précis et une photo aident les vendeurs à répondre vite.
          </p>
          <input
            value={item.title}
            onChange={(e) => patch(item.key, { title: e.target.value })}
            placeholder="Ex. Robe wax taille M, iPhone 13…"
            aria-label="Titre"
            className={FIELD}
          />
          <p className={LABEL}>Photos (optionnel)</p>
          <div className="flex gap-2.5 overflow-x-auto py-1">
            <button
              type="button"
              disabled={mediaBusy || item.images.length >= 8}
              onClick={() => uploader.current?.pick()}
              className="flex h-28 w-[124px] shrink-0 cursor-pointer flex-col items-center justify-center gap-1.5 rounded-2xl border border-dashed border-border px-2 text-xs font-bold disabled:opacity-60"
            >
              {mediaBusy ? <Loader2 className="size-6 animate-spin text-primary" /> : <ImagePlus className="size-6" />}
              {mediaBusy ? "Chargement…" : "Ajouter"}
              <span className="text-[10px] font-semibold text-muted-foreground">{item.images.length}/8</span>
            </button>
            {item.images.map((src, index) => (
              <div key={`${src}-${index}`} className="relative h-28 w-[92px] shrink-0 overflow-hidden rounded-2xl bg-muted">
                <MediaThumb src={src} className="size-full object-cover" />
                <button
                  type="button"
                  onClick={() =>
                    void askConfirm({ title: "Retirer la photo ?", confirmLabel: "Retirer" }).then((sure) => {
                      if (sure) patch(item.key, { images: item.images.filter((_, i) => i !== index) });
                    })
                  }
                  aria-label={`Retirer la photo ${index + 1}`}
                  className="absolute top-1.5 right-1.5 grid size-6 cursor-pointer place-items-center rounded-full bg-black/65 text-white"
                >
                  <X className="size-3.5" />
                </button>
              </div>
            ))}
          </div>
          <div className="hidden">
            <MediaUploader
              key={item.key}
              ref={uploader}
              urls={item.images}
              onChange={(images) => patch(item.key, { images })}
              max={8}
              onBusyChange={setMediaBusy}
            />
          </div>
          <p className={LABEL}>Détails (optionnel)</p>
          <textarea
            value={item.description}
            onChange={(e) => patch(item.key, { description: e.target.value })}
            placeholder="Modèle, couleur, taille ou détails utiles…"
            aria-label="Détails"
            rows={3}
            className={FIELD}
          />
        </section>
      ) : null}

      {step === 1 ? (
        <section className={CARD}>
          <h2 className="font-extrabold">Budget et préférences</h2>
          <p className={LABEL}>Catégorie</p>
          <div className="flex flex-wrap gap-2">
            {CATEGORIES.map((c) => (
              <button
                key={c.id}
                type="button"
                aria-pressed={item.category === c.id}
                onClick={() => patch(item.key, { category: c.id })}
                className={cn(
                  "cursor-pointer rounded-full border px-3 py-2 text-xs font-extrabold",
                  item.category === c.id ? "border-primary bg-primary text-primary-foreground" : "border-border bg-background",
                )}
              >
                {c.label}
              </button>
            ))}
          </div>
          <p className={LABEL}>État souhaité</p>
          <div className="grid grid-cols-2 gap-2">
            {(
              [
                { value: "NEW_SHOP", label: t("wanted.newShop"), Icon: Store },
                { value: "USED", label: t("wanted.used"), Icon: RefreshCw },
              ] as const
            ).map(({ value, label, Icon }) => (
              <button
                key={value}
                type="button"
                aria-pressed={item.condition === value}
                onClick={() => patch(item.key, { condition: value })}
                className={cn(
                  "flex cursor-pointer flex-col items-start gap-1.5 rounded-2xl border p-3 text-left text-[13px] font-extrabold",
                  item.condition === value ? "border-primary bg-primary text-primary-foreground" : "border-border bg-background",
                )}
              >
                <Icon className="size-[18px]" />
                {label}
              </button>
            ))}
          </div>
          <p className={LABEL}>Ton budget maximum</p>
          <input
            inputMode="decimal"
            value={item.budget}
            onChange={(e) =>
              patch(item.key, { budget: e.target.value.replace(",", ".").replace(/[^0-9.]/g, "") })
            }
            placeholder="Budget max (USD)"
            aria-label="Budget maximum en USD"
            className={FIELD}
          />
          <p className={LABEL}>Quantité (optionnel)</p>
          <input
            inputMode="numeric"
            value={item.quantity}
            onChange={(e) => {
              const digits = e.target.value.replace(/\D/g, "").replace(/^0+/, "");
              patch(item.key, {
                quantity: Number(digits) > WANTED_QUANTITY_MAX ? String(WANTED_QUANTITY_MAX) : digits,
              });
            }}
            placeholder="Ex. 2"
            aria-label="Quantité"
            className={FIELD}
          />
          <p className="flex gap-2 rounded-xl bg-muted p-2.5 text-xs leading-[17px] text-muted-foreground">
            <ShieldCheck className="size-4 shrink-0 text-primary" />
            Les vendeurs voient ton besoin et ton budget. Ton numéro n’est partagé qu’avec le vendeur dont tu acceptes l’offre, pour la livraison.
          </p>
        </section>
      ) : null}

      {step === 2 ? (
        <section className={CARD}>
          <h2 className="font-extrabold">Où recevoir les offres ?</h2>
          <p className="text-sm leading-5 text-muted-foreground">
            La ville et la commune suffisent. Le GPS reste facultatif.
          </p>
          <KinshasaAddressForm value={address} onChange={setAddress} enableMap />
          {products.map((p, index) => (
            <div key={p.key} className="flex items-center gap-2.5 rounded-2xl border border-border bg-background p-3">
              <span className="grid size-10 shrink-0 place-items-center rounded-full bg-primary/10 text-primary">
                <Search className="size-5" />
              </span>
              <button
                type="button"
                onClick={() => {
                  setCurrent(index);
                  setStep(0);
                }}
                className="min-w-0 flex-1 cursor-pointer text-left"
              >
                <span className="block truncate text-sm font-extrabold">{p.title || "Sans titre"}</span>
                <span className="block text-xs text-muted-foreground">
                  {p.condition === "USED" ? t("wanted.used") : t("wanted.newShop")} · max {p.budget || "—"} USD
                </span>
              </button>
              {products.length > 1 ? (
                <button
                  type="button"
                  onClick={() => removeProduct(p.key)}
                  aria-label={t("wanted.removeProduct")}
                  className="grid size-9 shrink-0 cursor-pointer place-items-center text-muted-foreground"
                >
                  <Trash2 className="size-4" />
                </button>
              ) : null}
            </div>
          ))}
          {!edit && products.length < WANTED_BATCH_MAX ? (
            <button
              type="button"
              onClick={addProduct}
              className="flex min-h-12 cursor-pointer items-center justify-center gap-1.5 rounded-2xl border border-primary/35 text-sm font-bold text-primary"
            >
              <Plus className="size-4" />
              {t("wanted.addProduct")}
            </button>
          ) : null}
        </section>
      ) : null}

      <div className="flex items-center gap-2.5">
        {step > 0 ? (
          <button
            type="button"
            onClick={() => setStep(step - 1)}
            aria-label="Étape précédente"
            className="grid h-[50px] w-11 shrink-0 cursor-pointer place-items-center rounded-2xl border border-border"
          >
            <ChevronLeft className="size-[22px]" />
          </button>
        ) : null}
        <button
          type="button"
          onClick={step < 2 ? nextStep : submit}
          disabled={loading || mediaBusy}
          className="flex min-h-[50px] flex-1 cursor-pointer items-center justify-center gap-2 rounded-2xl bg-primary font-extrabold text-primary-foreground disabled:opacity-70"
        >
          {loading ? <Loader2 className="size-4 animate-spin" /> : null}
          {step < 2 ? (
            <>
              Continuer
              <ArrowRight className="size-[17px]" />
            </>
          ) : loading ? (
            edit ? "Enregistrement…" : "Publication…"
          ) : edit ? (
            "Enregistrer"
          ) : products.length > 1 ? (
            t("wanted.publishMany")
          ) : (
            "Publier la demande"
          )}
        </button>
      </div>
    </div>
  );
}
