"use client";

import { useLeaveGuard } from "@/components/back-nav-context";
import { useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { ChevronDown, Coins, MapPin, Share2, Store } from "lucide-react";
import { toast } from "sonner";
import { BackButton } from "@/components/back-button";
import { CurrencyPicker } from "@/components/currency-picker";
import { NoShopNotice } from "@/components/no-shop-notice";
import { PageLoader } from "@/components/page-loader";
import { LogoPicker } from "@/components/seller/logo-picker";
import { ShopFxRateField } from "@/components/shop-fx-rate-field";
import {
  EMPTY_SHOP_LOCATION,
  ShopLocationFields,
  shopLocationPayload,
  type ShopLocationDraft,
} from "@/components/shop-location-fields";
import {
  EMPTY_SOCIAL_DRAFT,
  ShopSocialFields,
  socialPayloadFromDraft,
  type ShopSocialDraft,
} from "@/components/shop-social-fields";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { authClient } from "@/lib/auth-client";
import { fetchJson } from "@/lib/fetch-json";
import { DEFAULT_FX, type AppCurrency } from "@/lib/money";
import { noShopReason, useWorkAccount } from "@/lib/use-work-account";

function Section({
  icon: Icon,
  title,
  hint,
  right,
  children,
  id,
}: {
  icon: typeof Store;
  title: string;
  hint?: string;
  /** À droite du titre (ex. logo à choisir). */
  right?: React.ReactNode;
  children: React.ReactNode;
  id: string;
}) {
  return (
    <section aria-labelledby={`${id}-title`} id={id} className="scroll-mt-20 rounded-2xl border border-border bg-surface p-4 sm:p-5">
      <div className={right ? "mb-4 flex items-center gap-3" : "mb-4 flex items-start gap-3"}>
        <span className="grid size-9 shrink-0 place-items-center rounded-full bg-primary/15 text-primary">
          <Icon className="size-4.5" />
        </span>
        <div className="min-w-0 flex-1">
          <h2 id={`${id}-title`} className="font-heading text-base font-bold">
            {title}
          </h2>
          {hint ? <p className="text-xs text-muted-foreground">{hint}</p> : null}
        </div>
        {right}
      </div>
      {children}
    </section>
  );
}

export default function OnboardingPage() {
  const router = useRouter();
  const { data: session } = authClient.useSession();
  const [shopName, setShopName] = useState("");
  const [logoUrl, setLogoUrl] = useState<string | null>(null);
  const [logoUploading, setLogoUploading] = useState(false);
  const [description, setDescription] = useState("");
  const [location, setLocation] = useState<ShopLocationDraft>(EMPTY_SHOP_LOCATION);
  const [currency, setCurrency] = useState<AppCurrency>("USD");
  const [fxCdfPerUsd, setFxCdfPerUsd] = useState(DEFAULT_FX.cdfPerUsd);
  const [fxConfirmed, setFxConfirmed] = useState(false);
  const [socials, setSocials] = useState<ShopSocialDraft>(EMPTY_SOCIAL_DRAFT);
  const [submitted, setSubmitted] = useState(false);
  const [loading, setLoading] = useState(false);
  useLeaveGuard({
    dirty: Boolean(shopName.trim() || logoUrl || description.trim() || location.cityId),
    busy: loading,
  });

  const { work, loading: workLoading } = useWorkAccount();
  const noShop = noShopReason(work);
  const closedShop = noShop ? null : (work?.closedShopMessage ?? null);

  const nameMissing = shopName.trim().length < 2;

  async function onSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (!session) {
      router.push("/auth/login");
      return;
    }
    setSubmitted(true);
    // Premier bloc incomplet : on y amène, le message est sous le champ.
    const missing = nameMissing ? "identite" : !location.cityId ? "adresse" : !fxConfirmed ? "monnaie" : null;
    if (missing) {
      document.getElementById(missing)?.scrollIntoView({ behavior: "smooth", block: "start" });
      return;
    }
    setLoading(true);
    const { res, data } = await fetchJson<{
      error?: string;
      shop?: { id: string };
      organization?: { id: string };
    }>("/api/seller/onboard", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        shopName,
        description: description.trim() || undefined,
        logoUrl: logoUrl || undefined,
        currency,
        fxCdfPerUsd,
        fxConfirmed,
        ...shopLocationPayload(location),
        ...socialPayloadFromDraft(socials),
      }),
    });
    if (!res.ok) {
      setLoading(false);
      toast.error(data?.error ?? "Impossible de créer la boutique");
      return;
    }
    if (data?.organization?.id) {
      await authClient.organization.setActive({ organizationId: data.organization.id });
    }
    toast.success("Boutique créée. Publiez votre premier article !");
    router.push(data?.shop ? `/publish?shopId=${data.shop.id}` : "/publish");
  }

  if (workLoading) return <PageLoader />;
  if (noShop || closedShop) {
    return (
      <div className="mx-auto min-h-full w-full max-w-2xl flex-1 px-4 pt-16">
        <BackButton fallbackHref="/" />
        <NoShopNotice reason={noShop ?? closedShop!} closed={!noShop} />
      </div>
    );
  }

  return (
    <div className="mx-auto min-h-full w-full max-w-2xl flex-1 px-4 pt-16 pb-32 sm:px-6">
      <BackButton fallbackHref="/" />
      <h1 className="font-heading text-2xl font-bold">Créer mon Business</h1>
      <p className="mt-1 text-sm text-muted-foreground">
        Le nom, le pays et la ville suffisent pour commencer. Vous pourrez compléter le reste plus tard.
      </p>

      <form onSubmit={onSubmit} noValidate className="mt-6 space-y-4">
        <Section
          id="identite"
          icon={Store}
          title="Ton business"
          right={<LogoPicker url={logoUrl} onChange={setLogoUrl} onBusy={setLogoUploading} />}
        >
          <div className="space-y-1.5">
            <Label htmlFor="shop-name">
              Nom business <span className="text-destructive">*</span>
            </Label>
            <Input
              id="shop-name"
              value={shopName}
              maxLength={80}
              onChange={(e) => setShopName(e.target.value)}
              aria-invalid={(submitted && nameMissing) || undefined}
              aria-describedby={submitted && nameMissing ? "shop-name-error" : undefined}
              placeholder="Ex. Maison Amina"
              className="h-12 rounded-xl bg-surface-2 text-base sm:text-sm"
            />
            {submitted && nameMissing ? (
              <p id="shop-name-error" role="alert" className="text-xs text-destructive">
                Donnez un nom d’au moins 2 lettres
              </p>
            ) : null}
          </div>
          <div className="mt-4 space-y-1.5">
            <Label htmlFor="shop-description">
              Description <span className="font-normal text-muted-foreground">(facultatif)</span>
            </Label>
            <Textarea
              id="shop-description"
              value={description}
              maxLength={500}
              onChange={(e) => setDescription(e.target.value)}
              placeholder="Ce que vous vendez, en une phrase"
              className="min-h-20 rounded-xl bg-surface-2 text-base sm:text-sm"
            />
          </div>
        </Section>

        <Section id="adresse" icon={MapPin} title="Où est-il ?" hint="La ville décide des livraisons possibles.">
          <ShopLocationFields value={location} onChange={setLocation} showErrors={submitted} />
        </Section>

        <Section id="monnaie" icon={Coins} title="Monnaie et taux" hint="Vos prix s’affichent dans cette monnaie.">
          <div className="space-y-4">
            <CurrencyPicker value={currency} onChange={setCurrency} />
            <ShopFxRateField
              cdfPerUsd={fxCdfPerUsd}
              onCdfPerUsd={setFxCdfPerUsd}
              requireConfirm
              confirmed={fxConfirmed}
              onConfirmed={setFxConfirmed}
            />
            {submitted && !fxConfirmed ? (
              <p role="alert" className="text-xs text-destructive">
                Cochez la case pour valider le taux du jour
              </p>
            ) : null}
          </div>
        </Section>

        <details className="group rounded-2xl border border-border bg-surface">
          <summary className="flex min-h-16 cursor-pointer list-none items-center gap-3 px-4 sm:px-5 [&::-webkit-details-marker]:hidden">
            <span className="grid size-9 shrink-0 place-items-center rounded-full bg-primary/15 text-primary">
              <Share2 className="size-4.5" />
            </span>
            <span className="min-w-0 flex-1">
              <span className="block font-heading text-base font-bold">Réseaux sociaux</span>
              <span className="block text-xs text-muted-foreground">Facultatif : TikTok, Instagram, Facebook, X</span>
            </span>
            <ChevronDown className="size-5 text-muted-foreground transition-transform group-open:rotate-180" />
          </summary>
          <div className="px-4 pb-4 sm:px-5 sm:pb-5">
            <ShopSocialFields value={socials} onChange={setSocials} idPrefix="onboard" />
          </div>
        </details>

        <div className="fixed inset-x-0 bottom-0 z-40 border-t border-border bg-background/95 px-4 pt-3 pb-[calc(env(safe-area-inset-bottom,0px)+0.75rem)] backdrop-blur">
          <div className="mx-auto w-full max-w-2xl sm:px-2">
            <Button
              type="submit"
              disabled={loading || logoUploading}
              className="h-12 w-full rounded-xl bg-gradient-to-r from-[#ff5722] to-[#ff7a45] text-base font-bold text-white"
            >
              {loading ? "Création…" : "Créer mon Business"}
            </Button>
          </div>
        </div>
        <p className="text-center">
          <Link href="/" className="inline-flex min-h-11 items-center text-sm text-muted-foreground underline">
            Continuer comme acheteur
          </Link>
        </p>
      </form>
    </div>
  );
}
