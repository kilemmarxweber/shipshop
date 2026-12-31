import { pageMetadata } from "@/lib/seo";

export const metadata = pageMetadata({
  title: "Créer un compte · Kuetu Shop",
  description: "Créez votre compte Kuetu Shop pour acheter en sécurité et ouvrir votre Business.",
  path: "/auth/register",
});

export default function RegisterLayout({ children }: { children: React.ReactNode }) {
  return children;
}
