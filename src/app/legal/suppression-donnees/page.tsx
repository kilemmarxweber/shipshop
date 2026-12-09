import { LegalArticle } from "@/components/legal-article";

/**
 * Instructions de suppression des données : URL exigée par Meta (Facebook
 * Login), aussi utile pour Google et TikTok.
 */
export default function DataDeletionPage() {
  const contact = process.env.CONTACT_EMAIL?.trim() || "contact@klambocore.com";
  return (
    <LegalArticle
      title="Suppression des données"
      intro="Comment supprimer ton compte ShipShop et les données reçues de Facebook, Google ou TikTok."
      sections={[
        {
          title: "Demander la suppression du compte",
          body: [
            `Écris à ${contact} avec l’objet « Suppression de compte ShipShop », depuis l’e-mail du compte ou en indiquant le numéro de téléphone du compte.`,
            "Nous supprimons le profil, les connexions Facebook / Google / TikTok, les photos et les publications, puis nous te confirmons la suppression par e-mail.",
          ],
        },
        {
          title: "Retirer seulement l’accès d’un réseau social",
          body: [
            "Facebook : Paramètres → Apps et sites web → ShipShop → Supprimer.",
            "Google : myaccount.google.com/permissions → ShipShop → Supprimer l’accès.",
            "TikTok : Paramètres et confidentialité → Sécurité → Apps et services autorisés → ShipShop → Supprimer.",
            "ShipShop ne garde alors que les informations déjà enregistrées dans ton profil (nom, photo) ; demande la suppression du compte pour les effacer aussi.",
          ],
        },
        {
          title: "Ce qui est conservé",
          body: [
            "Les commandes et écritures financières sont conservées sans lien avec ton profil, le temps imposé par les litiges et les obligations comptables.",
          ],
        },
      ]}
    />
  );
}
