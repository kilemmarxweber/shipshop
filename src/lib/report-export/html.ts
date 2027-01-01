/** La page à imprimer ou à « Enregistrer en PDF » : blanche, A4, titres répétés. */
import { escapeHtml } from "@/lib/html-escape";
import { formatCell, formatDate, type ReportDoc } from "./doc";

/** Au-delà, l'imprimante du navigateur se fige : le reste est dans le fichier Excel. */
export const HTML_ROW_LIMIT = 2000;

export function toHtml(doc: ReportDoc) {
  const wide = doc.sections.some((section) => section.columns.length > 6);
  const e = (value: string) => escapeHtml(value);

  const summary = doc.summary
    .map(
      (line) =>
        `<div class="kpi"><div class="label">${e(line.label)}</div><div class="value">${e(formatCell(line.value, line.kind, doc.tz)) || "0"}</div></div>`,
    )
    .join("");

  const sections = doc.sections
    .map((section) => {
      const number = (i: number) =>
        section.columns[i]?.kind === "money" || section.columns[i]?.kind === "int" ? ' class="num"' : "";
      const head = section.columns.map((column, i) => `<th${number(i)}>${e(column.label)}</th>`).join("");
      const body = section.rows
        .slice(0, HTML_ROW_LIMIT)
        .map(
          (row) =>
            `<tr>${row.map((value, i) => `<td${number(i)}>${e(formatCell(value, section.columns[i]?.kind, doc.tz))}</td>`).join("")}</tr>`,
        )
        .join("");
      const cut =
        section.rows.length > HTML_ROW_LIMIT
          ? `<p class="note">${HTML_ROW_LIMIT} lignes affichées sur ${section.rows.length}. La liste complète est dans le fichier Excel.</p>`
          : "";
      const content = section.rows.length
        ? `<table><thead><tr>${head}</tr></thead><tbody>${body}</tbody></table>${cut}`
        : `<p class="note">Aucune ligne sur cette période.</p>`;
      return `<h2>${e(section.title)}</h2>${section.note ? `<p class="note">${e(section.note)}</p>` : ""}${content}`;
    })
    .join("");

  return `<!DOCTYPE html>
<html lang="fr"><head><meta charset="utf-8"/><title>${e(doc.fileName)}</title>
<style>
@page { size: A4 ${wide ? "landscape" : "portrait"}; margin: 12mm; }
* { box-sizing: border-box; }
body { margin: 0; font-family: Arial, Helvetica, sans-serif; color: #111; background: #fff; font-size: 11px; }
header { border-bottom: 3px solid #FF6600; padding-bottom: 8px; margin-bottom: 12px; }
.brand { font-weight: 800; font-size: 13px; color: #FF6600; }
h1 { margin: 4px 0 2px; font-size: 20px; }
h2 { margin: 18px 0 6px; font-size: 14px; page-break-after: avoid; }
.meta, .note { color: #555; margin: 2px 0; }
.kpis { display: flex; flex-wrap: wrap; gap: 6px; }
.kpi { border: 1px solid #ddd; border-radius: 6px; padding: 6px 10px; min-width: 130px; }
.label { color: #555; font-size: 10px; }
.value { font-weight: 800; font-size: 14px; }
table { width: 100%; border-collapse: collapse; }
thead { display: table-header-group; }
tr { page-break-inside: avoid; }
th, td { border-bottom: 1px solid #ddd; padding: 4px 5px; text-align: left; vertical-align: top; overflow-wrap: anywhere; }
th { background: #FFE3CC; font-size: 10px; -webkit-print-color-adjust: exact; print-color-adjust: exact; }
.num { text-align: right; white-space: nowrap; }
</style></head><body>
<header><div class="brand">Kuetu Shop</div><h1>${e(doc.title)}</h1>
<p class="meta">Période : ${e(doc.period)} · établi le ${e(formatDate(doc.generatedAt, doc.tz))}</p></header>
<div class="kpis">${summary}</div>
${sections}
${doc.notes.map((note) => `<p class="note">${e(note)}</p>`).join("")}
</body></html>`;
}
