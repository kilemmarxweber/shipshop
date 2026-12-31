"use client";

import { usePageBack } from "@/components/back-nav-context";
import { useI18n } from "@/components/i18n-provider";
import { Skeleton } from "@/components/motion/skeleton";
import {
  SettingsCard,
  SettingsPage,
  SettingsRow,
  SettingsSection,
} from "@/components/profile/settings-ui";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogTitle,
} from "@/components/ui/dialog";
import { authClient } from "@/lib/auth-client";
import { useTeamPresence } from "@/components/seller/team-invitations";
import { useAccountSummary } from "@/lib/use-account-summary";
import { usePartnerRole } from "@/lib/use-partner-role";
import { usePartnerAccount } from "@/lib/use-work-account";
import {
  Bell,
  Bike,
  Bookmark,
  BookOpen,
  BriefcaseBusiness,
  Building2,
  CircleHelp,
  CloudUpload,
  Contrast,
  FileText,
  Gift,
  Heart,
  Lock,
  LogOut,
  QrCode,
  Receipt,
  Settings,
  Shield,
  Sparkles,
  Store,
  Trophy,
  User,
  Users,
  Wallet,
  WandSparkles,
} from "lucide-react";
import { useRouter } from "next/navigation";
import { useState } from "react";

/** Paramètres et confidentialité — ouvert depuis ⚙ du profil (comme l'app). */
export default function SettingsRootPage() {
  usePageBack({ fallbackHref: "/profile" });
  const { t } = useI18n();
  const router = useRouter();
  const { summary } = useAccountSummary();
  /** Équipier d'une boutique (ou invité) : entrée « Équipes de boutiques ». */
  const team = useTeamPresence(Boolean(summary));
  const partnerRole = usePartnerRole();
  const [logoutOpen, setLogoutOpen] = useState(false);
  const [leaving, setLeaving] = useState(false);
  const page = (section: string) => `/profile/settings/${section}`;
  const work = summary?.work ?? null;
  const workOnly = summary?.workOnly ?? false;
  // Partenaire de livraison : ni achat, ni favoris, ni portefeuille personnel.
  const partnerAccount = usePartnerAccount();
  const partner = partnerAccount || work?.role === "partner";
  // Ni vente ni publication : avant même la réponse du serveur pour un partenaire.
  const noSelling = workOnly || partner;

  async function logout() {
    setLeaving(true);
    await authClient.signOut().catch(() => undefined);
    setLogoutOpen(false);
    router.replace("/");
  }

  return (
    <SettingsPage title="Paramètres et confidentialité">
      {partner ? null : (
        <SettingsSection title="Interactions">
          <SettingsRow icon={Heart} label="J’aime" href="/profile/liked" />
          <SettingsRow icon={Bookmark} label="Favoris" href="/profile/favorites" />
          <SettingsRow icon={QrCode} label={t("tickets.myTickets")} href="/tickets" />
          {workOnly ? null : (
            <SettingsRow icon={Trophy} label="Missions & classement" href="/community" />
          )}
        </SettingsSection>
      )}

      <SettingsSection title="Compte">
        <SettingsRow icon={User} label="Compte" href={page("account")} />
        <SettingsRow icon={Lock} label="Confidentialité" href={page("privacy")} />
        {noSelling ? null : (
          <SettingsRow
            icon={CloudUpload}
            label="Paramètres des publications"
            href={page("publications")}
          />
        )}
        {partner ? null : (
          <SettingsRow
            icon={Shield}
            label="Sécurité et autorisations"
            href={page("security")}
          />
        )}
      </SettingsSection>
      {partner ? (
        <SettingsSection title="Société">
          <SettingsRow icon={Wallet} label="Portefeuille de la société" href="/wallet" />
        </SettingsSection>
      ) : (
      <SettingsSection title="Achats et argent">
        <SettingsRow
          icon={Wallet}
          label="Portefeuille"
          value={summary?.balance}
          href="/wallet"
        />
        <SettingsRow
          icon={Receipt}
          label={workOnly ? "Mes achats" : "Mes commandes"}
          href="/orders"
        />
        {/* Livreur : l'espace est déjà son profil. Autres comptes : rien à y voir. */}
        {work?.courier && work.role !== "courier" ? (
          <SettingsRow icon={Bike} label="Espace livreur" href="/courier" />
        ) : null}
        {work?.role !== "partner" && (partnerRole === "partner" || partnerRole === "platform") ? (
          <SettingsRow
            icon={BriefcaseBusiness}
            label={
              partnerRole === "platform"
                ? "Partenaires de livraison"
                : "Espace partenaire"
            }
            href="/partner"
          />
        ) : null}
      </SettingsSection>
      )}

      <SettingsSection title="Contenu et affichage">
        <SettingsRow icon={Bell} label="Notifications" href="/notifications/settings" />
        {partner ? null : (
          <SettingsRow
            icon={Sparkles}
            label="Préférences de contenu"
            href={page("content")}
          />
        )}
        <SettingsRow
          icon={Contrast}
          label="Affichage et langue"
          href={page("display")}
        />
      </SettingsSection>

      {noSelling ? null : (
        <SettingsSection title="Vendeur">
          {!summary ? (
            <div className="flex min-h-[58px] items-center gap-3.5 px-4" aria-hidden>
              <Skeleton className="size-5 rounded-md" />
              <Skeleton className="h-4 w-40 rounded-full" />
            </div>
          ) : summary.isSeller ? (
            <>
              <SettingsRow icon={Store} label="Outils vendeur" href={page("seller")} />
              <SettingsRow
                icon={WandSparkles}
                label="Créer et animer"
                href={page("create")}
              />
            </>
          ) : (
            <SettingsRow icon={Building2} label="Ouvrir mon Business" href="/onboarding" />
          )}
          {team.teamShops || team.invitations ? (
            <SettingsRow
              icon={Users}
              label="Équipes de boutiques"
              value={
                team.invitations
                  ? `${team.invitations} invitation${team.invitations > 1 ? "s" : ""}`
                  : `${team.teamShops} boutique${team.teamShops > 1 ? "s" : ""}`
              }
              href={team.invitations && !team.teamShops ? "/shops/invitations" : "/shops"}
            />
          ) : null}
          {summary?.isOwner ? (
            <SettingsRow icon={Settings} label="Administration" href={page("admin")} />
          ) : null}
        </SettingsSection>
      )}

      <SettingsSection title="Aide et informations">
        <SettingsRow icon={CircleHelp} label="Aide et guide" href="/legal/aide" />
        <SettingsRow icon={BookOpen} label="Lexique Kwetu Shop" href="/legal/lexique" />
        {noSelling ? null : (
          <>
            <SettingsRow
              icon={Gift}
              label={t("settings.shiprewards")}
              href="/help/vendeur/shiprewards"
            />
            <SettingsRow icon={Store} label={t("settings.helpVendor")} href="/help/vendeur" />
          </>
        )}
        <SettingsRow icon={FileText} label="Conditions et politiques" href="/legal" />
      </SettingsSection>

      <SettingsCard>
        <SettingsRow
          destructive
          icon={LogOut}
          label={t("settings.logout")}
          onClick={() => setLogoutOpen(true)}
        />
      </SettingsCard>
      <p className="mt-1 text-center text-[11px] text-muted-foreground">
        Kwetu Shop
      </p>

      <Dialog
        open={logoutOpen}
        onOpenChange={(open) => {
          if (!leaving) setLogoutOpen(open);
        }}
      >
        <DialogContent
          showCloseButton={false}
          className="gap-3 rounded-[20px] border border-[rgba(127,127,140,0.22)] p-5 ring-0"
        >
          <span className="grid size-12 place-items-center rounded-2xl bg-primary/15 text-primary">
            <LogOut className="size-6" />
          </span>
          <DialogTitle className="text-xl font-extrabold">
            Se déconnecter ?
          </DialogTitle>
          <DialogDescription className="text-sm leading-5">
            {partner
              ? "Vous quittez votre compte sur cet appareil. L’espace et le portefeuille de la société restent liés à ce compte."
              : "Tu quittes ton compte sur cet appareil. Tes achats et ton portefeuille restent liés à ce compte."}
          </DialogDescription>
          <div className="mt-1 flex flex-col gap-2">
            <button
              type="button"
              disabled={leaving}
              onClick={() => setLogoutOpen(false)}
              className="min-h-12 cursor-pointer rounded-[14px] border border-[rgba(127,127,140,0.22)] bg-card text-base font-bold"
            >
              Annuler
            </button>
            <button
              type="button"
              disabled={leaving}
              onClick={() => void logout()}
              className="min-h-12 cursor-pointer rounded-[14px] bg-primary px-3 text-base font-extrabold text-primary-foreground disabled:opacity-60"
            >
              {leaving ? "…" : t("settings.logout")}
            </button>
          </div>
        </DialogContent>
      </Dialog>
    </SettingsPage>
  );
}
