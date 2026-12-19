"use client";

import { AppearanceSettings } from "@/components/appearance-settings";
import { usePageBack } from "@/components/back-nav-context";
import { EventTicketSettings } from "@/components/event-ticket-settings";
import { AccountBadges } from "@/components/growth/account-badges";
import { useI18n } from "@/components/i18n-provider";
import { GoLiveCard } from "@/components/live/go-live-card";
import { PageLoader } from "@/components/page-loader";
import { CisConsentSettings } from "@/components/profile/cis-consent-settings";
import { EditProfileForm } from "@/components/profile/edit-profile-form";
import {
  ProfileAvatar,
  SettingsCard,
  SettingsPage,
  SettingsRow,
  SettingsSection,
} from "@/components/profile/settings-ui";
import { ScrollAdSettings } from "@/components/scroll-ad-settings";
import { ShopHoursSettings } from "@/components/shop-hours-settings";
import {
  accountContact,
  KYC_LABEL,
  useAccountSummary,
  type AccountSummary,
} from "@/lib/use-account-summary";
import {
  Activity,
  Rocket,
  BadgeCheck,
  BarChart3,
  Building2,
  CircleCheck,
  CirclePlus,
  Clock,
  EyeOff,
  FileText,
  Flag,
  Images,
  Info,
  Map,
  MessagesSquare,
  PackageX,
  Radio,
  Receipt,
  ShieldAlert,
  ShieldCheck,
  Store,
  Tag,
  Trash2,
  Trophy,
  Users,
  UsersRound,
  Wallet,
  WandSparkles,
  Banknote,
  Shield,
  Pencil,
  type LucideIcon,
} from "lucide-react";
import { notFound, useParams } from "next/navigation";
import { useState, type ReactNode } from "react";

const TITLES = {
  account: "Compte",
  edit: "Modifier le profil",
  privacy: "Confidentialité",
  content: "Préférences de contenu",
  display: "Affichage et langue",
  security: "Sécurité et autorisations",
  seller: "Outils vendeur",
  hours: "Horaires de la boutique",
  create: "Créer et animer",
  admin: "Administration",
} as const;

type Section = keyof typeof TITLES;

const ADMIN_LINKS: [string, string, LucideIcon][] = [
  ["/shops/messaging", "Messagerie & SMS", MessagesSquare],
  ["/shops/admin/products", "Modération produits", Shield],
  ["/shops/admin/vendors", "Vendeurs & clients", UsersRound],
  ["/shops/admin/ledger", "Paiements", Banknote],
  ["/shops/admin/attention", "KPI attention", Activity],
  ["/shops/admin/boost", "ShipBoost", Rocket],
  ["/shops/admin/campaigns", "Stories partenaires", Images],
  ["/shops/admin/challenges", "Challenges", Flag],
  ["/shops/admin/expansion", "Expansion", Map],
  ["/shops/admin/content", "Contenu CMS", FileText],
  ["/shops/kyc", "Revue KYC", ShieldCheck],
  ["/shops/admin/issues", "Soucis après remise", PackageX],
  ["/shops/admin/moderation", "Modération contenu", EyeOff],
  ["/shops/admin/security", "Security Center", ShieldAlert],
];

/** Réglages d'une carte (horaires, apparence…) : sans marges propres. */
function Bare({ children }: { children: ReactNode }) {
  return (
    <div className="flex flex-col gap-[18px] [&>section]:m-0 [&>section]:rounded-[14px] [&>section]:border-0">
      {children}
    </div>
  );
}

function DeleteAccountCard() {
  return (
    <SettingsCard>
      <SettingsRow
        destructive
        icon={Trash2}
        label="Supprimer mon compte"
        href="/profile/delete-account"
      />
    </SettingsCard>
  );
}

function AccountSection({ summary }: { summary: AccountSummary }) {
  const [zoom, setZoom] = useState(false);
  const user = summary.user;
  const name = user?.name || "Utilisateur";
  const { email, phone } = accountContact(summary);
  return (
    <>
      <div className="flex items-center gap-3 rounded-[14px] bg-card p-3.5">
        <button
          type="button"
          disabled={!user?.image}
          onClick={() => setZoom(true)}
          aria-label="Agrandir la photo de profil"
          className="rounded-full enabled:cursor-zoom-in"
        >
          <ProfileAvatar name={name} image={user?.image ?? null} className="size-14 text-[22px]" />
        </button>
        <div className="min-w-0 flex-1 space-y-0.5">
          <p className="flex items-center gap-2">
            <span className="truncate text-lg font-extrabold">{name}</span>
            {summary.kycStatus === "APPROVED" ? (
              <CircleCheck aria-label="Compte vérifié" className="size-4 shrink-0 text-trust" />
            ) : null}
          </p>
          {email ? (
            <p className="truncate text-[13px] text-muted-foreground">{email}</p>
          ) : null}
          <p className="truncate text-[13px] text-muted-foreground">
            {phone || "Aucun téléphone"}
          </p>
        </div>
      </div>
      {summary.badges.length > 0 ? <AccountBadges badges={summary.badges} /> : null}
      <SettingsSection title="Informations">
        <SettingsRow icon={Pencil} label="Modifier le profil" href="/profile/settings/edit" />
        <SettingsRow
          icon={ShieldCheck}
          label="Vérification d’identité"
          value={KYC_LABEL[summary.kycStatus]}
          href="/kyc"
        />
        <SettingsRow icon={Wallet} label="Portefeuille" value={summary.balance} href="/wallet" />
      </SettingsSection>
      <DeleteAccountCard />
      {zoom && user?.image ? (
        <button
          type="button"
          className="fixed inset-0 z-50 flex cursor-zoom-out items-center justify-center bg-black/85 p-4 backdrop-blur-sm"
          onClick={() => setZoom(false)}
          aria-label="Fermer l’aperçu"
        >
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img
            src={user.image}
            alt={name}
            className="max-h-[85dvh] max-w-full rounded-2xl object-contain shadow-2xl"
          />
        </button>
      ) : null}
    </>
  );
}

export default function SettingsSectionPage() {
  const { section } = useParams<{ section: string }>();
  usePageBack({ fallbackHref: "/profile/settings" });
  const { t } = useI18n();
  const { summary, reload } = useAccountSummary();
  if (!(section in TITLES)) notFound();
  const current = section as Section;

  function body() {
    if (!summary) return <PageLoader />;
    switch (current) {
      case "account":
        return <AccountSection summary={summary} />;
      case "edit":
        return <EditProfileForm summary={summary} onSaved={reload} />;
      case "privacy":
        return (
          <>
            <SettingsSection title="Tes données">
              <CisConsentSettings />
            </SettingsSection>
            <SettingsSection title="Documents">
              <SettingsRow icon={Shield} label={t("settings.privacy")} href="/legal/confidentialite" />
              <SettingsRow icon={FileText} label={t("settings.terms")} href="/legal/cgu" />
              <SettingsRow icon={CircleCheck} label="Politique d’utilisation" href="/legal/utilisation" />
              <SettingsRow icon={Info} label="Mentions légales" href="/legal/mentions-legales" />
            </SettingsSection>
            <DeleteAccountCard />
          </>
        );
      case "content":
        return (
          <SettingsSection title="Recommandations">
            <CisConsentSettings />
          </SettingsSection>
        );
      case "display":
        return (
          <Bare>
            <AppearanceSettings />
          </Bare>
        );
      case "security":
        return (
          <SettingsSection title="Connexion">
            <SettingsRow
              icon={BadgeCheck}
              label="Vérification d’identité"
              value={KYC_LABEL[summary.kycStatus]}
              href="/kyc"
            />
          </SettingsSection>
        );
      case "seller":
        return (
          <>
            <SettingsSection title="Ma boutique">
              <SettingsRow icon={Tag} label="Mes produits" href="/shops/products" />
              <SettingsRow icon={Receipt} label="Commandes boutique" href="/shops/orders" />
              <SettingsRow icon={Users} label="Contacts clients" href="/shops/contacts" />
              <SettingsRow icon={BarChart3} label="Rapports" href="/shops/reports" />
              <SettingsRow
                icon={Store}
                label={summary.isOwner ? "Toutes les boutiques" : "Mes boutiques"}
                href="/shops"
              />
              <SettingsRow
                icon={Clock}
                label="Horaires de la boutique"
                href="/profile/settings/hours"
              />
            </SettingsSection>
            <SettingsSection title="Nouveau">
              <SettingsRow icon={CirclePlus} label="Publier un produit" href="/publish" />
              <SettingsRow icon={Building2} label="Créer mon Business" href="/onboarding" />
            </SettingsSection>
          </>
        );
      case "hours":
        return (
          <Bare>
            <ShopHoursSettings />
          </Bare>
        );
      case "create":
        return (
          <>
            <GoLiveCard variant="profile" />
            <SettingsSection title="Création & live">
              <SettingsRow icon={Trophy} label="Communauté" href="/community" />
              <SettingsRow icon={WandSparkles} label="Studio créateur" href="/creator" />
              <SettingsRow icon={Radio} label="Lives" href="/live" />
            </SettingsSection>
          </>
        );
      case "admin":
        if (!summary.isOwner) notFound();
        return (
          <>
            <SettingsSection title="Admin plateforme">
              {ADMIN_LINKS.map(([href, label, icon]) => (
                <SettingsRow key={href} icon={icon} label={label} href={href} />
              ))}
            </SettingsSection>
            <Bare>
              <ScrollAdSettings />
              <EventTicketSettings />
            </Bare>
          </>
        );
    }
  }

  return <SettingsPage title={TITLES[current]}>{body()}</SettingsPage>;
}
