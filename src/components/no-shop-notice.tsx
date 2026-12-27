import { Bike, Lock } from "lucide-react";
import Link from "next/link";

/** Explique pourquoi ce compte n'ouvre pas de boutique (livreur, partenaire, boutique fermée). */
export function NoShopNotice({ reason, closed = false }: { reason: string; closed?: boolean }) {
  const Icon = closed ? Lock : Bike;
  return (
    <div className="mx-auto flex w-full max-w-md flex-col items-center gap-3 px-5 py-16 text-center">
      <span className="grid size-14 place-items-center rounded-full bg-primary/15 text-primary">
        <Icon aria-hidden className="size-7" />
      </span>
      <h1 className="font-heading text-xl font-extrabold text-balance">
        {closed ? "Boutique fermée" : "Pas de boutique avec ce compte"}
      </h1>
      <p className="text-sm leading-5 text-muted-foreground">{reason}</p>
      <Link
        href="/profile"
        className="mt-2 inline-flex min-h-11 items-center justify-center rounded-[14px] bg-primary px-5 text-sm font-extrabold text-primary-foreground no-underline"
      >
        Retour à mon profil
      </Link>
    </div>
  );
}
