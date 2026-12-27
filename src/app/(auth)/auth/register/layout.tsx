import { pageMetadata } from "@/lib/seo";

export const metadata = pageMetadata({
  title: "Créer un compte · ShipShop",
  description: "Créez votre compte ShipShop pour acheter en sécurité et ouvrir votre boutique.",
  path: "/auth/register",
});

export default function RegisterLayout({ children }: { children: React.ReactNode }) {
  return children;
}
