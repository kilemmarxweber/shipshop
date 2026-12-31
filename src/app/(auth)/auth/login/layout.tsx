import { pageMetadata } from "@/lib/seo";

export const metadata = pageMetadata({
  title: "Connexion · Kuetu Shop",
  description: "Connectez-vous à Kuetu Shop pour acheter, vendre et suivre vos commandes.",
  path: "/auth/login",
});

export default function LoginLayout({ children }: { children: React.ReactNode }) {
  return children;
}
