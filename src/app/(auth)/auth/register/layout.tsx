import { pageMetadata } from "@/lib/seo";

export const metadata = pageMetadata({
  title: "Créer un compte · Kwetu Shop",
  description: "Créez votre compte Kwetu Shop pour acheter en sécurité et ouvrir votre Business.",
  path: "/auth/register",
});

export default function RegisterLayout({ children }: { children: React.ReactNode }) {
  return children;
}
