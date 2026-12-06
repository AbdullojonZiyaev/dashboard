// Printable QR labels for batches and units. Opens a print-ready page in a new window.

import QRCode from "qrcode";
import { fmtQty, kindLabel, qrText, stageOf } from "./tracking.js";
import { isAllergen, tagNames } from "./diet.js";

const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);

// items: [{ type: "batch" | "unit", code, title, note, tag }]  (tag: the word under the code, e.g. "MEAL BATCH")
export async function labelSheet(items, base) {
  const cells = await Promise.all(
    items.map(async (it) => {
      const svg = await QRCode.toString(qrText(it.type, it.code, base), { type: "svg", errorCorrectionLevel: "M", margin: 1 });
      return `<figure>${svg}<figcaption><b>${esc(it.code)}</b><span>${esc(it.title)}</span>${it.note ? `<small>${esc(it.note)}</small>` : ""}<em>${esc(it.tag ?? (it.type === "batch" ? "BATCH" : "UNIT"))}</em></figcaption></figure>`;
    }),
  );
  return `<!doctype html><html><head><meta charset="utf-8"><title>QR labels</title><style>
  body{font-family:system-ui,sans-serif;margin:12mm;color:#000}
  .bar{margin-bottom:8mm}.bar button{font:inherit;padding:6px 14px}
  main{display:grid;grid-template-columns:repeat(auto-fill,minmax(58mm,1fr));gap:6mm}
  figure{margin:0;border:1px dashed #999;padding:4mm;break-inside:avoid;text-align:center}
  svg{width:42mm;height:42mm}
  figcaption{display:flex;flex-direction:column;gap:1mm}
  b{font-size:16pt;letter-spacing:.5px}span{font-size:10pt}small{font-size:8pt;color:#444}
  em{font-style:normal;font-size:7pt;letter-spacing:2px;color:#444}
  @media print{.bar{display:none}body{margin:8mm}}
  </style></head><body><div class="bar"><button onclick="print()">Print</button> ${items.length} label(s). Scan with the dashboard's scan page, or the phone camera app.</div><main>${cells.join("")}</main></body></html>`;
}

export async function printLabels(items) {
  // Open the window first (inside the click), then fill it: browsers block pop-ups opened later
  const w = window.open("", "_blank");
  if (!w) throw new Error("The browser blocked the label window. Allow pop-ups for this site.");
  w.document.write("<p style='font-family:system-ui'>Making labels…</p>");
  const html = await labelSheet(items, `${location.origin}${location.pathname}`);
  w.document.open();
  w.document.write(html);
  w.document.close();
}

export const unitLabel = (u) => ({ type: "unit", code: u.code, title: u.name, note: kindLabel(u.kind) });
// The allergens go on the label too (from all its lots): "Contains: gluten, milk · May contain: sesame"
export const batchLabel = (b) => {
  const allergens = (b.contains_all ?? b.contains ?? []).filter(isAllergen);
  const may = b.may_contain_all ?? b.may_contain ?? [];
  return {
    type: "batch",
    code: b.code,
    title: b.meal_code ? `${b.meal_code} · ${b.name}` : b.name,
    note: [
      fmtQty(b),
      b.supplier,
      b.supplier_lot && `lot ${b.supplier_lot}`,
      b.flight,
      b.expires_at && `use by ${new Date(b.expires_at).toLocaleString([], { dateStyle: "short", timeStyle: "short" })}`,
      allergens.length && `Contains: ${tagNames(allergens).toLowerCase()}`,
      may.length && `May contain: ${tagNames(may).toLowerCase()}`,
    ]
      .filter(Boolean)
      .join(" · "),
    tag: stageOf(b.stage).label.toUpperCase(),
  };
};
