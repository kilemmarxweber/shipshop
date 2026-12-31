"use client";

import { findCity, useCities } from "@/components/city-select";
import { PhoneField } from "@/components/phone-field";
import { LogoPicker } from "@/components/seller/logo-picker";
import { ShopLocationEditor, type ShopLocation } from "@/components/shop-location-editor";
import {
  ShopSocialFields,
  socialDraftFromUrls,
  socialPayloadFromDraft,
} from "@/components/shop-social-fields";
import { DrawerActions, DrawerRow } from "@/components/ui/drawer-row";
import { Input } from "@/components/ui/input";
import { fetchJson } from "@/lib/fetch-json";
import { DEFAULT_FX, parseCurrency } from "@/lib/money";
import { isValidContactPhone } from "@/lib/phone";
import { cn } from "@/lib/utils";
import {
  Banknote,
  ChevronDown,
  ChevronRight,
  CircleAlert,
  MapPin,
  Megaphone,
  Package,
  Plus,
  Share2,
  Star,
  Store,
  Users,
} from "lucide-react";
import Link from "next/link";
import { useEffect, useRef, useState, type FormEvent, type ReactNode } from "react";
import { toast } from "sonner";

export type SellerShop = ShopLocation & {
  id: string;
  name: string;
  logoUrl?: string | null;
  contactPhone?: string | null;
  contactEmail?: string | null;
  currency?: string;
  fxCdfPerUsd?: number;
  isActive?: boolean;
  /** Type de commerce désactivé par l'équipe : invisible des acheteurs. */
  typeDisabled?: boolean;
  owner?: { id: string; name: string; email: string } | null;
  _count?: { products: number };
  proUntil?: string | null;
  tiktokUrl?: string | null;
  facebookUrl?: string | null;
  instagramUrl?: string | null;
  xUrl?: string | null;
};

type Saved = () => Promise<void>;
type Section = "identity" | "place" | "rate" | "social";

const FIELD = "h-12 rounded-xl border-transparent bg-[rgba(127,127,140,0.12)] px-3 text-base";

/** Enregistre une partie de la boutique (le serveur revérifie l'accès). */
async function patchShop(slug: string, body: object, failed: string) {
  const { res, data } = await fetchJson<{ error?: string; shop?: Partial<SellerShop> }>(
    `/api/shops/${encodeURIComponent(slug)}`,
    {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
    },
  );
  if (!res.ok) throw new Error(data?.error ?? failed);
  return data?.shop;
}

/** Envoi d'un tiroir : un seul à la fois, message, puis relecture. */
function useShopSave(onSaved: Saved) {
  const [saving, setSaving] = useState(false);
  async function save(run: () => Promise<void | false>, done: string) {
    if (saving) return;
    setSaving(true);
    try {
      if ((await run()) === false) return;
      toast.success(done);
      await onSaved();
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "Modification impossible");
    } finally {
      setSaving(false);
    }
  }
  return { saving, save };
}

function Field({
  id,
  label,
  required,
  error,
  children,
}: {
  id: string;
  label: string;
  required?: boolean;
  error?: string | false;
  children: ReactNode;
}) {
  return (
    <div className="flex flex-col gap-1.5">
      <label htmlFor={id} className="text-[13px] font-bold">
        {label}
        {required ? <span className="text-destructive"> *</span> : null}
      </label>
      {children}
      {error ? (
        <p id={`${id}-error`} role="alert" className="text-xs text-destructive">
          {error}
        </p>
      ) : null}
    </div>
  );
}

/** Nom et contacts (le logo est dans l'en-tête, enregistré dès qu'il est choisi). */
function IdentityEditor({ shop, onSaved }: { shop: SellerShop; onSaved: Saved }) {
  const initial = {
    name: shop.name,
    phone: shop.contactPhone ?? "",
    email: shop.contactEmail ?? "",
  };
  const [draft, setDraft] = useState(initial);
  /** Formulaire envoyé : les erreurs s'affichent sous les champs. */
  const [sent, setSent] = useState(false);
  const { saving, save } = useShopSave(onSaved);
  const id = `shop-${shop.id}`;
  const name = draft.name.trim();
  const phone = draft.phone.trim();
  const email = draft.email.trim();
  const dirty = name !== initial.name || phone !== initial.phone || email !== initial.email;
  const nameBad = sent && name.length < 2;
  // Un ancien numéro non modifié ne bloque pas le reste du formulaire.
  const phoneBad =
    sent && phone !== "" && phone !== initial.phone && !isValidContactPhone(phone);
  const emailBad = sent && email !== "" && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email);

  function submit(event: FormEvent) {
    event.preventDefault();
    setSent(true);
    if (
      name.length < 2 ||
      (phone !== "" && phone !== initial.phone && !isValidContactPhone(phone)) ||
      (email !== "" && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email))
    ) {
      return;
    }
    void save(async () => {
      await patchShop(
        shop.slug,
        { name, contactPhone: phone || null, contactEmail: email || null },
        "Modification impossible",
      );
    }, "Business mis à jour");
  }

  return (
    <form onSubmit={submit} noValidate className="flex flex-col gap-3">
      <Field
        id={`${id}-name`}
        label="Nom business"
        required
        error={nameBad && "Donne un nom d’au moins 2 lettres"}
      >
        <Input
          id={`${id}-name`}
          value={draft.name}
          maxLength={80}
          onChange={(event) => setDraft({ ...draft, name: event.target.value })}
          placeholder="Ex. Maison Amina"
          aria-invalid={nameBad || undefined}
          className={FIELD}
        />
      </Field>
      <div>
        <PhoneField
          id={`${id}-phone`}
          label="Téléphone / WhatsApp"
          value={draft.phone}
          onChange={(next) => setDraft({ ...draft, phone: next })}
          required={false}
          autoComplete="tel"
        />
        {phoneBad ? (
          <p role="alert" className="mt-1.5 text-xs text-destructive">
            Numéro incomplet
          </p>
        ) : null}
      </div>
      <Field id={`${id}-email`} label="E-mail de contact" error={emailBad && "E-mail invalide"}>
        <Input
          id={`${id}-email`}
          type="email"
          value={draft.email}
          maxLength={160}
          onChange={(event) => setDraft({ ...draft, email: event.target.value })}
          placeholder="Ex. contact@boutique.cd"
          autoComplete="email"
          autoCapitalize="none"
          aria-invalid={emailBad || undefined}
          className={FIELD}
        />
      </Field>
      <DrawerActions
        dirty={dirty}
        saving={saving}
        label="Enregistrer l’identité"
        onCancel={() => {
          setDraft(initial);
          setSent(false);
        }}
      />
    </form>
  );
}

/** Taux du jour de la boutique : francs congolais pour 1 dollar. */
function RateEditor({ shop, onSaved }: { shop: SellerShop; onSaved: Saved }) {
  const initial = String(shop.fxCdfPerUsd ?? DEFAULT_FX.cdfPerUsd);
  const [rate, setRate] = useState(initial);
  const [invalid, setInvalid] = useState(false);
  const { saving, save } = useShopSave(onSaved);

  function submit(event: FormEvent) {
    event.preventDefault();
    const next = Number(rate);
    if (!rate || next < 1 || next > 100_000) {
      setInvalid(true);
      return;
    }
    void save(async () => {
      await patchShop(shop.slug, { fxCdfPerUsd: next }, "Taux non enregistré");
    }, "Taux du jour enregistré");
  }

  return (
    <form onSubmit={submit} noValidate className="flex flex-col gap-3">
      <label
        className={cn(
          "flex h-12 items-center gap-2 rounded-xl border bg-[rgba(127,127,140,0.12)] px-3 text-sm font-semibold text-muted-foreground focus-within:ring-3 focus-within:ring-ring/50",
          invalid ? "border-destructive" : "border-transparent",
        )}
      >
        1 $US =
        <input
          value={rate}
          onChange={(event) => {
            setRate(event.target.value.replace(/\D/g, "").slice(0, 6));
            setInvalid(false);
          }}
          inputMode="numeric"
          aria-label="Taux du jour, francs congolais pour 1 dollar"
          aria-invalid={invalid || undefined}
          className="min-w-0 flex-1 bg-transparent text-base font-bold text-foreground outline-none"
        />
        CDF
      </label>
      {invalid ? (
        <p role="alert" className="text-xs text-destructive">
          Indique un taux entre 1 et 100 000
        </p>
      ) : null}
      <DrawerActions
        dirty={rate !== initial}
        saving={saving}
        label="Enregistrer le taux du jour"
        onCancel={() => {
          setRate(initial);
          setInvalid(false);
        }}
      />
    </form>
  );
}

const SOCIAL_LABELS = [
  ["tiktokUrl", "TikTok"],
  ["instagramUrl", "Instagram"],
  ["facebookUrl", "Facebook"],
  ["xUrl", "X"],
] as const;

function SocialEditor({ shop, onSaved }: { shop: SellerShop; onSaved: Saved }) {
  const initial = socialDraftFromUrls(shop);
  const [draft, setDraft] = useState(initial);
  const { saving, save } = useShopSave(onSaved);
  const dirty = JSON.stringify(draft) !== JSON.stringify(initial);

  function submit(event: FormEvent) {
    event.preventDefault();
    const payload = socialPayloadFromDraft(draft);
    void save(async () => {
      const saved = await patchShop(shop.slug, payload, "Réseaux non enregistrés");
      // Le serveur ignore sans erreur un lien qu'il ne reconnaît pas.
      const refused = SOCIAL_LABELS.filter(
        ([field]) => saved && field in saved && payload[field] && !saved[field],
      );
      if (refused.length) {
        toast.error(
          `${refused.map(([, label]) => label).join(", ")} : lien non reconnu, essaie avec @compte`,
        );
        return false;
      }
    }, "Réseaux sociaux enregistrés");
  }

  return (
    <form onSubmit={submit} noValidate className="flex flex-col gap-3">
      <ShopSocialFields
        bare
        idPrefix={`shop-${shop.id}`}
        value={draft}
        onChange={setDraft}
      />
      <DrawerActions
        dirty={dirty}
        saving={saving}
        label="Enregistrer les réseaux sociaux"
        onCancel={() => setDraft(initial)}
      />
    </form>
  );
}

/**
 * Une boutique de la liste : une ligne courte ; ouverte, ses raccourcis et son
 * formulaire rangé en tiroirs (un seul ouvert à la fois), comme dans l'app.
 */
export function ShopCard({
  shop,
  open,
  showOwner,
  proBusy,
  onToggle,
  onSaved,
  onPro,
}: {
  shop: SellerShop;
  open: boolean;
  /** Équipe Kwetu Shop : la liste mélange les boutiques de plusieurs vendeurs. */
  showOwner: boolean;
  proBusy: boolean;
  onToggle: () => void;
  onSaved: Saved;
  onPro: () => void;
}) {
  const { cities } = useCities();
  const [section, setSection] = useState<Section | null>(null);
  const card = useRef<HTMLElement>(null);
  const touched = useRef(false);

  // La carte d'au-dessus s'est refermée : on garde la ligne touchée à l'écran.
  useEffect(() => {
    if (open && touched.current) card.current?.scrollIntoView({ block: "nearest" });
  }, [open]);

  const products = shop._count?.products ?? 0;
  const city = findCity(cities, shop.cityId)?.name ?? "";
  const address = [shop.address, shop.quartier, shop.commune, city].filter(Boolean).join(", ");
  const pro = shop.proUntil != null && new Date(shop.proUntil) > new Date();
  const socials = SOCIAL_LABELS.filter(([field]) => shop[field]?.trim())
    .map(([, label]) => label)
    .join(", ");

  const drawer = (key: Section) => ({
    open: section === key,
    onToggle: () => setSection(section === key ? null : key),
  });
  const saved = async () => {
    await onSaved();
    setSection(null);
  };

  /** Le logo s'enregistre dès qu'il est choisi, sans passer par le formulaire. */
  async function saveLogo(next: string | null) {
    await patchShop(shop.slug, { logoUrl: next }, "Logo non enregistré");
    toast.success(next ? "Logo mis à jour" : "Logo retiré");
    await onSaved();
  }

  const shortcuts = [
    { label: "Entrer", icon: Store, href: `/shop/${shop.slug}` },
    { label: "Produits", icon: Package, href: `/shops/products?shopId=${shop.id}` },
    { label: "Publier", icon: Plus, href: `/publish?shopId=${shop.id}` },
    // Propriétaire (ou équipe Kwetu Shop) : inviter et choisir les rôles.
    { label: "Équipe", icon: Users, href: `/shops/team?shopId=${shop.id}` },
  ];

  return (
    <article
      ref={card}
      className={cn(
        "scroll-my-24 overflow-hidden rounded-2xl border bg-card transition-colors",
        open ? "border-primary" : "border-[rgba(127,127,140,0.22)]",
      )}
    >
      <button
        type="button"
        onClick={() => {
          touched.current = true;
          onToggle();
        }}
        aria-expanded={open}
        aria-label={`Gérer ${shop.name}`}
        className="flex min-h-[62px] w-full cursor-pointer items-center gap-3 px-3.5 py-2.5 text-left outline-none hover:bg-[rgba(127,127,140,0.08)] focus-visible:bg-[rgba(127,127,140,0.14)]"
      >
        <span className="grid size-[42px] shrink-0 place-items-center overflow-hidden rounded-xl bg-primary font-extrabold text-primary-foreground">
          {shop.logoUrl ? (
            // eslint-disable-next-line @next/next/no-img-element
            <img src={shop.logoUrl} alt="" className="size-full object-cover" />
          ) : (
            shop.name.slice(0, 1).toUpperCase()
          )}
        </span>
        <span className="min-w-0 flex-1">
          <span className={cn("block text-[15px] font-extrabold", !open && "truncate")}>
            {shop.name}
          </span>
          <span className="block truncate text-xs leading-[17px] text-muted-foreground">
            {[
              shop.typeDisabled ? "Type désactivé" : shop.isActive === false ? "Hors ligne" : "",
              `${products} produit${products > 1 ? "s" : ""}`,
              pro ? "ShopPro" : "",
              showOwner ? shop.owner?.name : city,
            ]
              .filter(Boolean)
              .join(" · ")}
          </span>
        </span>
        {shop.cityId ? null : (
          <CircleAlert aria-label="Ville à indiquer" className="size-[18px] shrink-0 text-[#f5a524]" />
        )}
        <ChevronDown
          aria-hidden
          className={cn(
            "size-5 shrink-0 text-muted-foreground transition-transform",
            open && "rotate-180",
          )}
        />
      </button>

      {open ? (
        <>
          <div className="flex gap-2 px-3.5 pb-3.5">
            {shortcuts.map(({ label, icon: Icon, href }) => (
              <Link
                key={label}
                href={href}
                className="flex min-h-11 min-w-0 flex-1 items-center justify-center gap-1.5 rounded-xl bg-[rgba(127,127,140,0.14)] text-[13px] font-bold no-underline hover:bg-[rgba(127,127,140,0.22)]"
              >
                <Icon aria-hidden className="size-4 shrink-0" />
                {label}
              </Link>
            ))}
          </div>
          {/* ShopCreator : promoteurs qui demandent à présenter le Business en live. */}
          <Link
            href={`/shops/promoters?shopId=${shop.id}`}
            className="mx-3.5 mb-3.5 flex items-center gap-3 rounded-xl border border-[rgba(127,127,140,0.22)] px-3 py-2.5 no-underline hover:bg-[rgba(127,127,140,0.08)]"
          >
            <Megaphone aria-hidden className="size-[18px] shrink-0 text-primary" />
            <span className="min-w-0 flex-1">
              <span className="block text-sm font-bold">Promoteurs en live</span>
              <span className="block text-xs text-muted-foreground">
                Accepte ou refuse ceux qui veulent présenter tes produits
              </span>
            </span>
            <ChevronRight aria-hidden className="size-4 shrink-0 text-muted-foreground" />
          </Link>

          <DrawerRow
            icon={Store}
            title="Ton business"
            hint={
              [shop.contactPhone, shop.contactEmail].filter(Boolean).join(" · ") ||
              "Aucun contact indiqué"
            }
            right={<LogoPicker url={shop.logoUrl ?? null} onChange={saveLogo} />}
            {...drawer("identity")}
          >
            <IdentityEditor
              key={JSON.stringify([shop.name, shop.contactPhone, shop.contactEmail])}
              shop={shop}
              onSaved={saved}
            />
          </DrawerRow>
          <DrawerRow
            icon={MapPin}
            title="Localisation"
            hint={
              shop.cityId
                ? address || "Ville indiquée"
                : "Ville à indiquer : livraison impossible"
            }
            warning={!shop.cityId}
            {...drawer("place")}
          >
            <ShopLocationEditor
              key={JSON.stringify([shop.cityId, shop.commune, shop.quartier, shop.address])}
              shop={shop}
              onSaved={saved}
            />
          </DrawerRow>
          <DrawerRow
            icon={Banknote}
            title="Taux du jour"
            hint={`1 $US = ${(shop.fxCdfPerUsd ?? DEFAULT_FX.cdfPerUsd).toLocaleString("fr-FR")} CDF · prix en ${parseCurrency(shop.currency)}`}
            {...drawer("rate")}
          >
            <RateEditor key={shop.fxCdfPerUsd} shop={shop} onSaved={saved} />
          </DrawerRow>
          <DrawerRow
            icon={Share2}
            title="Réseaux sociaux"
            hint={socials || "Aucun lien ajouté"}
            {...drawer("social")}
          >
            <SocialEditor
              key={JSON.stringify([shop.tiktokUrl, shop.instagramUrl, shop.facebookUrl, shop.xUrl])}
              shop={shop}
              onSaved={saved}
            />
          </DrawerRow>

          <button
            type="button"
            onClick={onPro}
            disabled={proBusy}
            aria-busy={proBusy || undefined}
            className="flex min-h-14 w-full cursor-pointer items-center gap-3 border-t border-[rgba(127,127,140,0.22)] px-3.5 py-2 text-left outline-none hover:bg-[rgba(127,127,140,0.08)] focus-visible:bg-[rgba(127,127,140,0.14)] disabled:cursor-default disabled:opacity-60"
          >
            <Star aria-hidden className="size-5 shrink-0 text-primary" />
            <span className="min-w-0 flex-1">
              <span className="block text-sm font-bold">ShopPro</span>
              <span className="block text-xs leading-[17px] text-muted-foreground">
                {pro
                  ? `Actif jusqu’au ${new Date(shop.proUntil as string).toLocaleDateString("fr-FR")}`
                  : "10 $US par mois"}
              </span>
            </span>
            <span className="text-[13px] font-extrabold">
              {proBusy ? "…" : pro ? "Prolonger" : "Activer"}
            </span>
          </button>
        </>
      ) : null}
    </article>
  );
}
