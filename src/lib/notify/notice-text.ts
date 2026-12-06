/** Rendu pur (sans base) des textes de notification traduits. */
import { dictionaries, type Messages } from "@/lib/i18n/dictionaries";
import type { UserLocale } from "@/lib/user-locale";

export type NoticeKey = keyof Messages["notices"];

/**
 * Texte traduit d'une notification : clés du dictionnaire `notices`
 * (lib/i18n/dictionaries.ts) rendues dans la langue du destinataire.
 * `fallbacks` : clé utilisée quand une variable est vide (ex. nom absent).
 */
export type NoticeText = {
  title: NoticeKey;
  body: NoticeKey;
  vars?: Record<string, string | null | undefined>;
  fallbacks?: Record<string, NoticeKey>;
};

export function renderNotice(locale: UserLocale, text: NoticeText) {
  const dict = dictionaries[locale].notices;
  const fill = (template: string) =>
    template
      .replace(/\{(\w+)\}/g, (_, name: string) => {
        const value = text.vars?.[name]?.trim();
        if (value) return value;
        const fallback = text.fallbacks?.[name];
        return fallback ? dict[fallback] : "";
      })
      .replace(/\s{2,}/g, " ")
      .trim();
  return { title: fill(dict[text.title]), body: fill(dict[text.body]) };
}
