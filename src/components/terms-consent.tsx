"use client";

import { Check, FileText, Loader2, ShieldCheck } from "lucide-react";
import Link from "next/link";
import { Fragment, useEffect, useState } from "react";

import { useI18n } from "@/components/i18n-provider";
import { LegalBodyLine } from "@/components/legal-body-line";
import { Button } from "@/components/ui/button";
import { Sheet, SheetContent, SheetTitle } from "@/components/ui/sheet";
import { cn } from "@/lib/utils";

export type TermsTab = "cgu" | "confidentialite";

/** Forme de /api/legal/:slug (texte en vigueur, sans l'embarquer ici). */
type LegalDocJson = {
  title: string;
  intro?: string;
  version: string;
  updatedAt: string;
  sections: { title: string; body: string[] }[];
};

/** Un seul appel par document et par page. */
const docCache = new Map<TermsTab, Promise<LegalDocJson>>();

function loadDoc(slug: TermsTab) {
  let pending = docCache.get(slug);
  if (!pending) {
    pending = fetch(`/api/legal/${slug}`).then((res) => {
      if (!res.ok) throw new Error(`legal ${res.status}`);
      return res.json() as Promise<LegalDocJson>;
    });
    // Échec : on réessaiera à la prochaine ouverture.
    pending.catch(() => docCache.delete(slug));
    docCache.set(slug, pending);
  }
  return pending;
}

export function useTermsDoc(slug: TermsTab, enabled: boolean) {
  const [state, setState] = useState<{
    slug: TermsTab;
    doc: LegalDocJson | null;
  } | null>(null);
  useEffect(() => {
    if (!enabled) return;
    let live = true;
    loadDoc(slug).then(
      (doc) => {
        if (live) setState({ slug, doc });
      },
      () => {
        if (live) setState({ slug, doc: null });
      },
    );
    return () => {
      live = false;
    };
  }, [slug, enabled]);
  const current = state?.slug === slug ? state : null;
  return { doc: current?.doc ?? null, failed: current ? !current.doc : false };
}

export function formatTermsDate(iso: string, locale: string) {
  const date = new Date(`${iso}T12:00:00`);
  if (Number.isNaN(date.getTime())) return iso;
  return date.toLocaleDateString(locale, {
    day: "numeric",
    month: "long",
    year: "numeric",
  });
}

/**
 * Tiroir de lecture des CGU et de la politique de confidentialité. Avec
 * `onAccept`, le bas du tiroir propose « J'ai lu et j'accepte ».
 */
export function TermsSheet({
  open,
  onOpenChange,
  initialTab = "cgu",
  accepted = false,
  onAccept,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  initialTab?: TermsTab;
  accepted?: boolean;
  onAccept?: () => void;
}) {
  const { t, locale } = useI18n();
  const [tab, setTab] = useState<TermsTab>(initialTab);
  // Chaque ouverture repart sur l'onglet demandé.
  const [openedFor, setOpenedFor] = useState(open);
  if (open !== openedFor) {
    setOpenedFor(open);
    if (open) setTab(initialTab);
  }
  const { doc, failed } = useTermsDoc(tab, open);

  return (
    <Sheet open={open} onOpenChange={onOpenChange}>
      <SheetContent
        side="bottom"
        className="max-h-[88dvh] gap-0 rounded-t-3xl p-0"
      >
        <div
          aria-hidden
          className="mx-auto mt-2.5 h-1 w-10 shrink-0 rounded-full bg-foreground/20"
        />
        <div className="flex items-center gap-2.5 px-5 pt-3 pr-14 pb-3">
          <span className="grid size-8 shrink-0 place-items-center rounded-[10px] bg-trust/15 text-trust">
            <FileText className="size-4" />
          </span>
          <SheetTitle className="truncate text-base font-extrabold">
            {t("auth.termsSheetTitle")}
          </SheetTitle>
        </div>

        <div
          role="tablist"
          className="mx-5 flex shrink-0 gap-1 rounded-xl bg-foreground/[0.06] p-1"
        >
          {(
            [
              { id: "cgu", label: t("auth.termsTabTerms") },
              { id: "confidentialite", label: t("auth.termsTabPrivacy") },
            ] as const
          ).map((item) => {
            const on = tab === item.id;
            return (
              <button
                key={item.id}
                type="button"
                role="tab"
                aria-selected={on}
                onClick={() => setTab(item.id)}
                className={cn(
                  "flex-1 cursor-pointer rounded-[10px] py-2 text-[13px] font-bold transition-colors",
                  on
                    ? "bg-background text-foreground shadow-sm"
                    : "text-muted-foreground hover:text-foreground",
                )}
              >
                {item.label}
              </button>
            );
          })}
        </div>

        <div className="min-h-0 flex-1 space-y-4 overflow-y-auto px-5 py-4">
          {doc ? (
            <>
              <div>
                <h2 className="font-heading text-lg font-extrabold">
                  {doc.title}
                </h2>
                <p className="mt-0.5 text-xs font-semibold text-muted-foreground">
                  {t("auth.termsVersion")
                    .replace("{v}", doc.version)
                    .replace("{date}", formatTermsDate(doc.updatedAt, locale))}
                </p>
                {locale !== "fr" && t("auth.termsFrenchOnly") ? (
                  <p className="mt-0.5 text-xs text-muted-foreground">
                    {t("auth.termsFrenchOnly")}
                  </p>
                ) : null}
              </div>
              {doc.intro ? (
                <p className="text-sm leading-relaxed text-muted-foreground">
                  {doc.intro}
                </p>
              ) : null}
              {doc.sections.map((section) => (
                <section
                  key={section.title}
                  className="space-y-2 rounded-2xl bg-foreground/[0.04] p-4"
                >
                  <h3 className="font-heading text-sm font-bold">
                    {section.title}
                  </h3>
                  {section.body.map((line, i) => (
                    <LegalBodyLine key={`${i}-${line.slice(0, 32)}`} line={line} />
                  ))}
                </section>
              ))}
            </>
          ) : failed ? (
            <p className="py-8 text-center text-sm text-muted-foreground">
              {t("auth.termsLoadFailed")
                .split("{link}")
                .map((part, i) => (
                  <Fragment key={i}>
                    {i > 0 ? (
                      <Link
                        href={`/legal/${tab}`}
                        target="_blank"
                        className="font-semibold text-primary underline underline-offset-2"
                      >
                        {tab === "cgu"
                          ? t("auth.termsTabTerms")
                          : t("auth.termsTabPrivacy")}
                      </Link>
                    ) : null}
                    {part}
                  </Fragment>
                ))}
            </p>
          ) : (
            <div className="grid place-items-center py-12">
              <Loader2 className="size-6 animate-spin text-muted-foreground" />
            </div>
          )}
        </div>

        {onAccept ? (
          <div className="shrink-0 border-t border-border px-5 pt-3 pb-[calc(env(safe-area-inset-bottom,0px)+1rem)]">
            {accepted ? (
              <p className="flex min-h-12 items-center justify-center gap-2 text-sm font-bold text-trust">
                <Check className="size-4" />
                {t("auth.termsAccepted")}
              </p>
            ) : (
              <Button
                type="button"
                onClick={onAccept}
                className="h-12 w-full text-base font-bold"
              >
                <Check className="size-4" />
                {t("auth.termsAccept")}
              </Button>
            )}
          </div>
        ) : null}
      </SheetContent>
    </Sheet>
  );
}

/**
 * « J'accepte les CGU » à l'inscription : le lien et le bouton « Lire »
 * ouvrent le texte avant de cocher.
 */
export function TermsCheckbox({
  id,
  checked,
  onCheckedChange,
  invalid = false,
}: {
  id: string;
  checked: boolean;
  onCheckedChange: (checked: boolean) => void;
  /** Envoi tenté sans cocher : la ligne est mise en avant. */
  invalid?: boolean;
}) {
  const { t } = useI18n();
  const [open, setOpen] = useState(false);
  return (
    <>
      <div
        className={cn(
          "flex items-center gap-3 rounded-xl border px-3 py-2.5 transition-colors",
          invalid && !checked
            ? "border-primary bg-primary/10"
            : "border-transparent",
        )}
      >
        <input
          id={id}
          type="checkbox"
          checked={checked}
          onChange={(e) => onCheckedChange(e.target.checked)}
          aria-invalid={invalid && !checked}
          className="size-5 shrink-0 cursor-pointer accent-trust"
        />
        <label htmlFor={id} className="flex-1 cursor-pointer text-sm">
          {t("auth.termsAcceptPrefix")}{" "}
          <button
            type="button"
            onClick={(e) => {
              e.preventDefault();
              setOpen(true);
            }}
            className="cursor-pointer font-bold text-trust underline underline-offset-2"
          >
            {t("auth.termsShort")}
          </button>
        </label>
        <button
          type="button"
          onClick={() => setOpen(true)}
          className="inline-flex h-8 shrink-0 cursor-pointer items-center gap-1 rounded-full border border-border px-3 text-xs font-semibold transition-colors hover:border-primary hover:text-primary"
        >
          <FileText className="size-3.5" />
          {t("auth.termsRead")}
        </button>
      </div>
      <TermsSheet
        open={open}
        onOpenChange={setOpen}
        accepted={checked}
        onAccept={() => {
          onCheckedChange(true);
          setOpen(false);
        }}
      />
    </>
  );
}

/**
 * Sous les boutons Google, Facebook et TikTok : continuer vaut acceptation
 * (le serveur enregistre la version en vigueur à la création du compte).
 * `pill` : encart avec bouclier et liens verts, comme l'écran de l'app.
 */
export function SocialTermsNotice({
  className,
  variant = "line",
}: {
  className?: string;
  variant?: "line" | "pill";
}) {
  const { t } = useI18n();
  const [tab, setTab] = useState<TermsTab | null>(null);
  const pill = variant === "pill";
  const link = (target: TermsTab, label: string) => (
    <button
      type="button"
      onClick={() => setTab(target)}
      className={cn(
        "cursor-pointer font-semibold",
        pill
          ? "font-bold text-trust hover:underline"
          : "text-foreground underline underline-offset-2 hover:text-primary",
      )}
    >
      {label}
    </button>
  );
  const text = (pill ? t("auth.termsNetworkNotice") : t("auth.termsSocialNotice"))
    .split(/(\{terms\}|\{privacy\})/)
    .map((part, i) => (
      <Fragment key={i}>
        {part === "{terms}"
          ? link("cgu", t("auth.termsShort"))
          : part === "{privacy}"
            ? link("confidentialite", t("auth.termsPrivacyLink"))
            : part}
      </Fragment>
    ));
  return (
    <>
      {pill ? (
        <div
          className={cn(
            "flex items-center gap-2 rounded-[14px] border border-[rgba(127,127,140,0.30)] bg-card px-3 py-2",
            className,
          )}
        >
          <ShieldCheck className="size-4 shrink-0 text-trust" aria-hidden />
          <p className="flex-1 text-xs leading-4 text-muted-foreground">{text}</p>
        </div>
      ) : (
        <p
          className={cn(
            "text-center text-xs leading-4 text-muted-foreground",
            className,
          )}
        >
          {text}
        </p>
      )}
      <TermsSheet
        open={tab !== null}
        onOpenChange={(next) => {
          if (!next) setTab(null);
        }}
        initialTab={tab ?? "cgu"}
      />
    </>
  );
}
