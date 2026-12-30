import assert from "node:assert/strict";
import { customRange } from "../report-custom-range";
import { formatCell, formatDate, formatMoneyValue, type ReportDoc } from "./doc";
import { HTML_ROW_LIMIT, toHtml } from "./html";
import { columnName, crc32, sheetNames, toXlsx } from "./xlsx";

assert.equal(formatMoneyValue(0), "0,00");
assert.equal(formatMoneyValue(123456789), "1 234 567,89");
assert.equal(formatMoneyValue(-5), "-0,05");
assert.equal(formatCell(-1200, "int", 0), "-1 200");
assert.equal(formatCell(null, "money", 0), "");
// Kinshasa : tz = -60, une heure de plus qu'en UTC.
assert.equal(formatDate(new Date("2026-12-30T23:30:00Z"), -60), "31/12/2026 00:30");

assert.equal(columnName(0), "A");
assert.equal(columnName(25), "Z");
assert.equal(columnName(26), "AA");
assert.deepEqual(sheetNames(["Ventes", "ventes", "A/B : C"]), ["Ventes", "ventes 2", "A B   C"]);
assert.equal(crc32(new TextEncoder().encode("123456789")), 0xcbf43926);

const doc: ReportDoc = {
  fileName: "essai",
  title: "Rapport <d'essai>",
  period: "30 jours",
  tz: -60,
  generatedAt: new Date("2026-12-30T12:00:00Z"),
  summary: [{ label: "Montant", value: 150, kind: "money" }],
  notes: ["Une note & une autre"],
  sections: [
    {
      title: "Ventes",
      columns: [{ label: "Article" }, { label: "Montant", kind: "money" }, { label: "Date", kind: "date" }],
      rows: [["=HYPERLINK(\"x\")\u0001", 1999, new Date("2026-12-30T12:00:00Z")]],
    },
  ],
};

const bytes = toXlsx(doc);
const text = new TextDecoder().decode(bytes);
assert.equal(String.fromCharCode(...bytes.slice(0, 2)), "PK");
for (const part of ["[Content_Types].xml", "xl/workbook.xml", "xl/styles.xml", "xl/worksheets/sheet2.xml"]) {
  assert.ok(text.includes(part), part);
}
// Un texte reste un texte : jamais une formule.
assert.ok(!text.includes("<f>"));
assert.ok(text.includes("=HYPERLINK(&quot;x&quot;)"));
assert.ok(!text.includes("\u0001<"));
assert.ok(text.includes("<v>19.99</v>"), "montant en unités");

const html = toHtml(doc);
assert.ok(html.includes("Rapport &lt;d&#39;essai&gt;"));
assert.ok(html.includes("19,99"));
assert.ok(html.includes("A4 portrait"));

const long = toHtml({
  ...doc,
  sections: [{ title: "Long", columns: [{ label: "n", kind: "int" }], rows: Array.from({ length: HTML_ROW_LIMIT + 1 }, (_, i) => [i]) }],
});
assert.ok(long.includes(`${HTML_ROW_LIMIT} lignes affichées sur ${HTML_ROW_LIMIT + 1}`));

// Période libre : les deux jours compris, de minuit à minuit à Kinshasa.
const range = customRange(new URLSearchParams("period=range&from=2026-12-01&to=2026-12-03&tz=-60"));
assert.equal(range?.from.toISOString(), "2026-11-30T23:00:00.000Z");
assert.equal(range?.to.toISOString(), "2026-12-03T23:00:00.000Z");
const reversed = customRange(new URLSearchParams("period=range&from=2026-12-03&to=2026-12-01&tz=-60"));
assert.equal(reversed?.from.toISOString(), range?.from.toISOString());
for (const bad of ["period=30d", "period=range", "period=range&from=2026-02-30&to=2026-03-01", "period=range&from=x&to=y"]) {
  assert.equal(customRange(new URLSearchParams(bad)), null, bad);
}

console.log("report-export : ok");
