import { LegalArticle } from "@/components/legal-article";

/** Corps de l’e-mail prérempli : de quoi retrouver le compte. */
const REQUEST_BODY = [
  "Bonjour,",
  "",
  "Je demande la suppression de mon compte Kuetu Shop et des données associées.",
  "",
  "Nom du compte : ",
  "E-mail ou téléphone du compte : ",
].join("\r\n");

/**
 * Demande de suppression du compte et des données : URL publique exigée par
 * Meta (Facebook Login) et Google Play, aussi utile pour TikTok.
 */
export default function DataDeletionPage() {
  const contact = process.env.CONTACT_EMAIL?.trim() || "contact@klambocore.com";
  const requestHref =
    `mailto:${contact}?subject=${encodeURIComponent("Suppression de compte Kuetu Shop")}` +
    `&body=${encodeURIComponent(REQUEST_BODY)}`;
  return (
    <LegalArticle
      title="Suppression des données"
      intro="Comment supprimer ton compte Kuetu Shop et les données reçues de Facebook, Google ou TikTok."
      action={
        <a
          href={requestHref}
          className="inline-flex min-h-11 items-center justify-center rounded-xl bg-primary px-4 py-2 text-center text-sm font-bold text-white"
        >
          Demander la suppression de mon compte
        </a>
      }
      sections={[
        {
          title: "Demander la suppression du compte",
          body: [
            "Dans l’app ou sur le site : Profil → Paramètres → Compte → Supprimer mon compte.",
            `Sans l’app : touche le bouton ci-dessus, ou écris à ${contact} avec l’objet « Suppression de compte Kuetu Shop », depuis l’e-mail du compte ou en indiquant le numéro de téléphone du compte.`,
            "Nous supprimons le profil, les connexions Facebook / Google / TikTok, les photos et les publications, puis nous te confirmons la suppression par e-mail.",
            "À régler avant : commandes en cours, litige ouvert, solde du portefeuille. Si tu vends sur Kuetu Shop, ta boutique est fermée en même temps.",
          ],
        },
        {
          title: "Retirer seulement l’accès d’un réseau social",
          body: [
            "Facebook : Paramètres → Apps et sites web → Kuetu Shop (ou ShipShop, notre ancien nom) → Supprimer.",
            "Google : myaccount.google.com/permissions → Kuetu Shop (ou ShipShop) → Supprimer l’accès.",
            "TikTok : Paramètres et confidentialité → Sécurité → Apps et services autorisés → Kuetu Shop (ou ShipShop) → Supprimer.",
            "Kuetu Shop ne garde alors que les informations déjà enregistrées dans ton profil (nom, photo) ; demande la suppression du compte pour les effacer aussi.",
          ],
        },
        {
          title: "Ce qui est conservé",
          body: [
            "Les commandes et écritures financières sont conservées sans lien avec ton profil, le temps imposé par les litiges et les obligations comptables.",
            "Le nom d’une boutique et les articles déjà vendus restent visibles dans les commandes des acheteurs.",
          ],
        },
      ]}
    />
  );
}
