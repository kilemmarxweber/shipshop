/**
 * Classeur Excel (.xlsx) sans dépendance : des feuilles XML dans un zip « sans
 * compression ». Les textes sont écrits en ligne, donc jamais lus comme des
 * formules ; montants et dates restent de vrais nombres, additionnables.
 */
import { localTime, type Cell, type CellKind, type ReportDoc } from "./doc";

const STYLE = { text: 0, head: 1, money: 2, int: 3, date: 4, title: 5 } as const;

type SheetCell = { value: Cell; kind?: CellKind; style?: number };

function xml(value: string) {
  return (
    value
      // Caractères de contrôle interdits en XML (le fichier serait illisible).
      .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\uFFFE\uFFFF]/g, "")
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;")
  );
}

export function columnName(index: number) {
  let name = "";
  for (let n = index + 1; n > 0; n = Math.floor((n - 1) / 26)) {
    name = String.fromCharCode(65 + ((n - 1) % 26)) + name;
  }
  return name;
}

/** Excel compte les jours depuis le 30 décembre 1899. */
function serial(date: Date, tz: number) {
  return localTime(date, tz).getTime() / 86_400_000 + 25_569;
}

function cellXml(cell: SheetCell, ref: string, tz: number) {
  const { value, kind, style } = cell;
  if (value === null || value === "") return "";
  if (value instanceof Date) {
    return `<c r="${ref}" s="${style ?? STYLE.date}"><v>${serial(value, tz)}</v></c>`;
  }
  if (typeof value === "number" && Number.isFinite(value)) {
    const money = kind === "money";
    return `<c r="${ref}" s="${style ?? (money ? STYLE.money : STYLE.int)}"><v>${money ? value / 100 : value}</v></c>`;
  }
  return `<c r="${ref}" s="${style ?? STYLE.text}" t="inlineStr"><is><t xml:space="preserve">${xml(String(value).slice(0, 32_000))}</t></is></c>`;
}

function sheetXml(
  rows: SheetCell[][],
  widths: number[],
  tz: number,
  table?: { columns: number; rows: number },
) {
  const data = rows
    .map(
      (row, r) =>
        `<row r="${r + 1}">${row.map((cell, c) => cellXml(cell, `${columnName(c)}${r + 1}`, tz)).join("")}</row>`,
    )
    .join("");
  const cols = widths
    .map((width, i) => `<col min="${i + 1}" max="${i + 1}" width="${width}" customWidth="1"/>`)
    .join("");
  // Tableau : ligne de titres figée et filtres.
  const view = table
    ? `<sheetViews><sheetView workbookViewId="0"><pane ySplit="1" topLeftCell="A2" activePane="bottomLeft" state="frozen"/></sheetView></sheetViews>`
    : "";
  const filter =
    table && table.rows > 0
      ? `<autoFilter ref="A1:${columnName(table.columns - 1)}${table.rows + 1}"/>`
      : "";
  return (
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>` +
    `<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">` +
    `${view}<cols>${cols}</cols><sheetData>${data}</sheetData>${filter}</worksheet>`
  );
}

/** 31 caractères au plus, sans [ ] : * ? / \, et jamais deux fois le même. */
export function sheetNames(titles: string[]) {
  const used = new Set<string>();
  return titles.map((title, index) => {
    const base = title.replace(/[[\]:*?/\\]/g, " ").trim().slice(0, 31) || `Feuille ${index + 1}`;
    let name = base;
    for (let n = 2; used.has(name.toLowerCase()); n += 1) name = `${base.slice(0, 28)} ${n}`;
    used.add(name.toLowerCase());
    return name;
  });
}

const STYLES =
  `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>` +
  `<styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">` +
  `<numFmts count="1"><numFmt numFmtId="164" formatCode="dd/mm/yyyy hh:mm"/></numFmts>` +
  `<fonts count="3"><font><sz val="11"/><name val="Calibri"/></font>` +
  `<font><b/><sz val="11"/><name val="Calibri"/></font>` +
  `<font><b/><sz val="14"/><name val="Calibri"/></font></fonts>` +
  `<fills count="3"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill>` +
  `<fill><patternFill patternType="solid"><fgColor rgb="FFFFE3CC"/><bgColor indexed="64"/></patternFill></fill></fills>` +
  `<borders count="1"><border><left/><right/><top/><bottom/><diagonal/></border></borders>` +
  `<cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs>` +
  `<cellXfs count="6">` +
  `<xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/>` +
  `<xf numFmtId="0" fontId="1" fillId="2" borderId="0" xfId="0" applyFont="1" applyFill="1"/>` +
  `<xf numFmtId="4" fontId="0" fillId="0" borderId="0" xfId="0" applyNumberFormat="1"/>` +
  `<xf numFmtId="3" fontId="0" fillId="0" borderId="0" xfId="0" applyNumberFormat="1"/>` +
  `<xf numFmtId="164" fontId="0" fillId="0" borderId="0" xfId="0" applyNumberFormat="1"/>` +
  `<xf numFmtId="0" fontId="2" fillId="0" borderId="0" xfId="0" applyFont="1"/>` +
  `</cellXfs><cellStyles count="1"><cellStyle name="Normal" xfId="0" builtinId="0"/></cellStyles></styleSheet>`;

const CRC_TABLE = Uint32Array.from({ length: 256 }, (_, n) => {
  let c = n;
  for (let k = 0; k < 8; k += 1) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  return c >>> 0;
});

export function crc32(bytes: Uint8Array) {
  let c = 0xffffffff;
  for (const byte of bytes) c = CRC_TABLE[(c ^ byte) & 0xff]! ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

/** Zip sans compression : suffisant pour un classeur de quelques milliers de lignes. */
export function zip(files: { name: string; data: string }[]) {
  const encoder = new TextEncoder();
  const chunks: Uint8Array[] = [];
  const central: Uint8Array[] = [];
  let offset = 0;

  const header = (size: number, fields: [number, number][]) => {
    const bytes = new Uint8Array(size);
    const view = new DataView(bytes.buffer);
    let at = 0;
    for (const [value, width] of fields) {
      if (width === 4) view.setUint32(at, value, true);
      else view.setUint16(at, value, true);
      at += width;
    }
    return bytes;
  };

  for (const file of files) {
    const name = encoder.encode(file.name);
    const data = encoder.encode(file.data);
    const crc = crc32(data);
    // Drapeau 0x0800 : noms en UTF-8. Date fixe : 1er janvier 1980.
    const common: [number, number][] = [
      [20, 2], [0x0800, 2], [0, 2], [0, 2], [0x21, 2],
      [crc, 4], [data.length, 4], [data.length, 4], [name.length, 2], [0, 2],
    ];
    const local = header(30, [[0x04034b50, 4], ...common]);
    chunks.push(local, name, data);
    central.push(
      header(46, [[0x02014b50, 4], [20, 2], ...common, [0, 2], [0, 2], [0, 2], [0, 4], [offset, 4]]),
      name,
    );
    offset += local.length + name.length + data.length;
  }

  const centralSize = central.reduce((sum, part) => sum + part.length, 0);
  const end = header(22, [
    [0x06054b50, 4], [0, 2], [0, 2], [files.length, 2], [files.length, 2],
    [centralSize, 4], [offset, 4], [0, 2],
  ]);

  const parts = [...chunks, ...central, end];
  const out = new Uint8Array(parts.reduce((sum, part) => sum + part.length, 0));
  let at = 0;
  for (const part of parts) {
    out.set(part, at);
    at += part.length;
  }
  return out;
}

export function toXlsx(doc: ReportDoc) {
  const { tz } = doc;
  const summary: SheetCell[][] = [
    [{ value: doc.title, style: STYLE.title }],
    [{ value: `Période : ${doc.period}` }],
    [{ value: "Établi le" }, { value: doc.generatedAt }],
    [],
    ...doc.summary.map((line) => [{ value: line.label }, { value: line.value, kind: line.kind }]),
    [],
    ...doc.notes.map((note) => [{ value: note }]),
  ];

  const sheets = [
    { title: "Résumé", xml: sheetXml(summary, [34, 22], tz) },
    ...doc.sections.map((section) => {
      const rows: SheetCell[][] = [
        section.columns.map((column) => ({ value: column.label, style: STYLE.head })),
        ...section.rows.map((row) =>
          row.map((value, i) => ({ value, kind: section.columns[i]?.kind })),
        ),
      ];
      const widths = section.columns.map(
        (column) => column.width ?? (column.kind === "text" || !column.kind ? 22 : 16),
      );
      return {
        title: section.title,
        xml: sheetXml(rows, widths, tz, { columns: section.columns.length, rows: section.rows.length }),
      };
    }),
  ];
  const names = sheetNames(sheets.map((sheet) => sheet.title));

  const declaration = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>`;
  const relationships = "http://schemas.openxmlformats.org/officeDocument/2006/relationships";

  return zip([
    {
      name: "[Content_Types].xml",
      data:
        `${declaration}<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">` +
        `<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>` +
        `<Default Extension="xml" ContentType="application/xml"/>` +
        `<Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/>` +
        `<Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/>` +
        sheets
          .map(
            (_, i) =>
              `<Override PartName="/xl/worksheets/sheet${i + 1}.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>`,
          )
          .join("") +
        `</Types>`,
    },
    {
      name: "_rels/.rels",
      data:
        `${declaration}<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">` +
        `<Relationship Id="rId1" Type="${relationships}/officeDocument" Target="xl/workbook.xml"/></Relationships>`,
    },
    {
      name: "xl/workbook.xml",
      data:
        `${declaration}<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="${relationships}"><sheets>` +
        names.map((name, i) => `<sheet name="${xml(name)}" sheetId="${i + 1}" r:id="rId${i + 1}"/>`).join("") +
        `</sheets></workbook>`,
    },
    {
      name: "xl/_rels/workbook.xml.rels",
      data:
        `${declaration}<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">` +
        sheets
          .map(
            (_, i) =>
              `<Relationship Id="rId${i + 1}" Type="${relationships}/worksheet" Target="worksheets/sheet${i + 1}.xml"/>`,
          )
          .join("") +
        `<Relationship Id="rId${sheets.length + 1}" Type="${relationships}/styles" Target="styles.xml"/></Relationships>`,
    },
    { name: "xl/styles.xml", data: STYLES },
    ...sheets.map((sheet, i) => ({ name: `xl/worksheets/sheet${i + 1}.xml`, data: sheet.xml })),
  ]);
}
