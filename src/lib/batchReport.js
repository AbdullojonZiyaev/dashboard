// Reports on the live batch tracking data (backend): ingredient lots, production batches, meal batches.
//   - batch report (PDF / Excel): the chosen stages and period, with status flags and a summary
//   - trace report (PDF): one batch, back to its lots and suppliers, forward to meals and flights
//     (what a recall hits) and every unit it was in, with the temperature there
// jsPDF and ExcelJS are loaded only when a button is pressed.

import { STAGES, api, batchStays, fmtQty, missingInputs, stageOf, stayTemps, traceBack, traceForward, treeBatches, tsOf } from "./tracking.js";
import { leftOf } from "./validate.js";
import { HALAL_TEXT, isAllergen, tagNames } from "./diet.js";
import { downloadBlob, fileStamp } from "./export.js";
import { fmtDateTime, fmtSpan } from "./format.js";

export const PERIODS = [
  ["1", "Last 24 h", 86400],
  ["7", "Last 7 days", 7 * 86400],
  ["30", "Last 30 days", 30 * 86400],
  ["all", "All time", null],
];
export const periodOf = (key) => PERIODS.find(([k]) => k === key) ?? PERIODS[2];

const NAVY = [31, 94, 255];
const RED = [190, 30, 30];
// The built-in PDF fonts only cover Latin-1
const pdfText = (s) => String(s ?? "–").replace(/→/g, "->").replace(/[−–]/g, "-").replace(/[✓✕]/g, "").replace(/·/g, "|");
const round = (x) => Math.round(x * 1000) / 1000;
// Excel has no time zones and ExcelJS writes dates as UTC: shift so the sheet shows this browser's local time
const excelTime = (ms) => new Date(ms - new Date(ms).getTimezoneOffset() * 60000);

// ---- choosing and describing batches (pure: tested) ----

// Batches of the chosen stages registered in the period; closed ones only when asked
export function selectBatches(batches, { stages, periodS = null, includeClosed = false, now }) {
  return batches
    .filter((b) => stages.includes(b.stage) && (includeClosed || b.active) && (periodS === null || tsOf(b.created_at) >= now - periodS))
    .sort((a, b) => STAGES.findIndex((s) => s.key === a.stage) - STAGES.findIndex((s) => s.key === b.stage) || Date.parse(b.created_at) - Date.parse(a.created_at));
}

// Problems and notes for one batch, worst first
export function batchFlags(b, now) {
  const out = [];
  const exp = tsOf(b.expires_at);
  if (exp && exp < now) out.push("expired");
  else if (exp && exp - now < 86400) out.push("use-by within 24 h");
  if (missingInputs(b)) out.push("not traceable");
  if (b.stage !== "meal" && leftOf(b) === 0) out.push("used up");
  if (b.problems?.length) out.push(b.problems.some((p) => p.kind === "halal") ? "not halal" : "breaks its special meal");
  if (b.dispatched_at) out.push(`dispatched on ${b.flight}`);
  else if (!b.active) out.push("closed");
  return out;
}

// One report row: the facts in plain text
export function reportRow(b, unitName, now, byCode = new Map()) {
  return {
    code: b.code,
    stage: stageOf(b.stage).label,
    name: b.name,
    quantity: fmtQty(b) || "–",
    left: b.stage === "meal" || leftOf(b) === null ? "–" : `${round(leftOf(b))} ${b.quantity_unit ?? ""}`.trim(),
    supplier: [b.supplier, b.supplier_lot && `lot ${b.supplier_lot}`].filter(Boolean).join(", ") || "–",
    flight: b.flight ?? "–",
    mealCode: b.meal_code ?? "–",
    allergens: tagNames((b.contains_all ?? []).filter(isAllergen)) || "–",
    mayContain: tagNames(b.may_contain_all ?? []) || "–",
    halal: HALAL_TEXT[b.halal_status] ?? "–",
    madeFrom: (b.inputs ?? []).map((i) => (i.amount ? `${i.code} (${round(i.amount)} ${byCode.get(i.code)?.quantity_unit ?? ""})`.replace(" )", ")") : i.code)).join(", ") || (missingInputs(b) ? "NOTHING LINKED" : "–"),
    wentInto: (b.used_in ?? []).join(", ") || "–",
    now: b.dispatched_at ? `on flight ${b.flight}` : !b.active ? "closed" : b.container ? unitName(b.container) : "not in a unit",
    registered: fmtDateTime(tsOf(b.created_at)),
    useBy: b.expires_at ? fmtDateTime(tsOf(b.expires_at)) : "–",
    closed: b.closed_at ? `${fmtDateTime(tsOf(b.closed_at))}${b.closed_by ? ` by ${b.closed_by}` : ""}` : "",
    flags: batchFlags(b, now).join(", "),
  };
}

// Counts per stage for the summary
export function summarize(rows, stages, now) {
  return stages.map((key) => {
    const list = rows.filter((b) => b.stage === key);
    const flags = list.map((b) => batchFlags(b, now));
    return {
      stage: stageOf(key).plural,
      total: list.length,
      open: list.filter((b) => b.active).length,
      closed: list.filter((b) => !b.active).length,
      inUnit: list.filter((b) => b.active && b.container).length,
      expired: flags.filter((f) => f.includes("expired")).length,
      notTraceable: flags.filter((f) => f.includes("not traceable")).length,
      usedUp: flags.filter((f) => f.includes("used up")).length,
    };
  });
}

// Columns per stage: what matters for that stage
function columnsFor(stage) {
  const c = [
    ["Code", "code"],
    ["Name", "name"],
    ["Quantity", "quantity"],
  ];
  if (stage !== "meal") c.push(["Left", "left"]);
  if (stage === "ingredient") c.push(["Supplier", "supplier"]);
  if (stage !== "ingredient") c.push(["Made from", "madeFrom"]);
  if (stage !== "meal") c.push(["Went into", "wentInto"]);
  if (stage === "meal") c.push(["Flight", "flight"], ["Special meal", "mealCode"]);
  c.push(["Allergens", "allergens"]);
  c.push(["Now", "now"], ["Registered", "registered"], ["Use by", "useBy"], ["Flags", "flags"]);
  return c;
}

const unitNamer = (units) => {
  const names = Object.fromEntries(units.map((u) => [u.code, u.name]));
  return (c) => (c ? (names[c] ?? c) : null);
};

// ---- PDF helpers ----

async function newPdf(orientation, title, subtitle) {
  const [{ jsPDF }, { autoTable }] = await Promise.all([import("jspdf"), import("jspdf-autotable")]);
  const doc = new jsPDF({ unit: "mm", format: "a4", orientation });
  const W = doc.internal.pageSize.getWidth();
  const H = doc.internal.pageSize.getHeight();
  const M = 12;
  const st = { y: 34 };
  doc.setFillColor(...NAVY).rect(0, 0, W, 26, "F");
  doc.setTextColor(255, 255, 255).setFont("helvetica", "bold").setFontSize(16);
  doc.text(pdfText(title), M, 12);
  doc.setFont("helvetica", "normal").setFontSize(9.5);
  doc.text(pdfText(subtitle), M, 19);
  const ensure = (h) => {
    if (st.y + h > H - 14) {
      doc.addPage();
      st.y = M;
    }
  };
  const heading = (text) => {
    ensure(14);
    doc.setFont("helvetica", "bold").setFontSize(12.5).setTextColor(...NAVY);
    doc.text(pdfText(text), M, st.y + 5);
    st.y += 9;
    doc.setTextColor(20, 33, 61).setFont("helvetica", "normal").setFontSize(9.5);
  };
  const para = (text, color) => {
    const lines = doc.splitTextToSize(pdfText(text), W - 2 * M);
    ensure(lines.length * 4.6 + 2);
    if (color) doc.setTextColor(...color);
    doc.setFont("helvetica", "normal").setFontSize(9.5).text(lines, M, st.y + 4);
    doc.setTextColor(20, 33, 61);
    st.y += lines.length * 4.6 + 3;
  };
  const table = (head, body, opts = {}) => {
    autoTable(doc, {
      startY: st.y,
      head: [head.map(pdfText)],
      body: body.map((r) => r.map(pdfText)),
      margin: { left: M, right: M },
      styles: { fontSize: 8, cellPadding: 1.4, overflow: "linebreak" },
      headStyles: { fillColor: NAVY },
      alternateRowStyles: { fillColor: [244, 246, 250] },
      ...opts,
    });
    st.y = doc.lastAutoTable.finalY + 6;
  };
  const finish = (name) => {
    const pages = doc.getNumberOfPages();
    for (let i = 1; i <= pages; i++) {
      doc.setPage(i);
      doc.setFontSize(8).setTextColor(120, 128, 140);
      doc.text(pdfText(`Meal Track & Trace · ${title} · page ${i} of ${pages}`), M, H - 6);
    }
    doc.save(name);
  };
  return { doc, st, heading, para, table, finish };
}

// Flags column in red when there is a problem
const redFlags = (col) => (data) => {
  if (data.section === "body" && data.column.index === col && data.cell.raw && data.cell.raw !== "–" && data.cell.raw !== "closed" && !String(data.cell.raw).startsWith("dispatched")) data.cell.styles.textColor = RED;
};

// ---- batch report ----

export async function downloadBatchesPdf({ batches, units, stages, period, includeClosed, now = Date.now() / 1000 }) {
  const [, label, periodS] = periodOf(period);
  const rows = selectBatches(batches, { stages, periodS, includeClosed, now });
  const unitName = unitNamer(units);
  const byCode = new Map(batches.map((b) => [b.code, b]));
  const p = await newPdf("landscape", "Batch Report", `Generated ${fmtDateTime(now)} · registered: ${label.toLowerCase()} · ${stages.map((s) => stageOf(s).plural.toLowerCase()).join(", ")}${includeClosed ? " · closed included" : " · open only"}`);

  p.heading("Summary");
  p.table(
    ["Stage", "Batches", "Open", "Closed", "In a unit now", "Expired", "Not traceable", "Used up"],
    summarize(rows, stages, now).map((s) => [s.stage, s.total, s.open, s.closed, s.inUnit, s.expired, s.notTraceable, s.stage.startsWith("Meal") ? "–" : s.usedUp]),
  );
  const problems = rows.filter((b) => b.active && batchFlags(b, now).some((f) => f === "expired" || f === "not traceable"));
  if (problems.length)
    p.para(`Needs attention: ${problems.map((b) => `${b.code} (${batchFlags(b, now).filter((f) => f === "expired" || f === "not traceable").join(", ")})`).join("; ")}.`, RED);
  else if (rows.length) p.para("No open batch in this report is expired or untraceable.");

  for (const key of stages) {
    const list = rows.filter((b) => b.stage === key);
    p.heading(`${stageOf(key).plural} (${list.length})`);
    if (!list.length) {
      p.para(`No ${stageOf(key).plural.toLowerCase()} match.`);
      continue;
    }
    const cols = columnsFor(key);
    const flagCol = cols.findIndex(([, k]) => k === "flags");
    p.table(
      cols.map(([h]) => h),
      list.map((b) => {
        const r = reportRow(b, unitName, now, byCode);
        return cols.map(([, k]) => r[k] || "–");
      }),
      { didParseCell: redFlags(flagCol) },
    );
  }
  p.finish(`batch-report_${fileStamp(now)}.pdf`);
  return rows.length;
}

export async function downloadBatchesExcel({ batches, units, stages, period, includeClosed, now = Date.now() / 1000 }) {
  const [, label, periodS] = periodOf(period);
  const rows = selectBatches(batches, { stages, periodS, includeClosed, now });
  const unitName = unitNamer(units);
  const byCode = new Map(batches.map((b) => [b.code, b]));
  const { default: ExcelJS } = await import("exceljs");
  const wb = new ExcelJS.Workbook();
  wb.creator = "Meal Track & Trace dashboard";
  wb.created = new Date(now * 1000);
  const sheet = (name, columns, data) => {
    const ws = wb.addWorksheet(name, { views: [{ state: "frozen", ySplit: 1 }] });
    ws.columns = columns.map(([header, key, width]) => ({ header, key, width: width ?? 16 }));
    ws.getRow(1).font = { bold: true, color: { argb: "FFFFFFFF" } };
    ws.getRow(1).fill = { type: "pattern", pattern: "solid", fgColor: { argb: "FF1F5EFF" } };
    data.forEach((r) => ws.addRow(r));
    if (columns.length) ws.autoFilter = { from: { row: 1, column: 1 }, to: { row: 1, column: columns.length } };
    return ws;
  };

  const summary = wb.addWorksheet("Summary");
  summary.columns = [{ width: 26 }, { width: 12 }, { width: 10 }, { width: 10 }, { width: 14 }, { width: 10 }, { width: 14 }, { width: 10 }];
  summary.addRow(["Batch report"]).font = { bold: true, size: 14 };
  summary.addRow(["Generated", fmtDateTime(now)]);
  summary.addRow(["Registered", label]);
  summary.addRow(["Closed batches", includeClosed ? "included" : "not included"]);
  summary.addRow([]);
  const h = summary.addRow(["Stage", "Batches", "Open", "Closed", "In a unit now", "Expired", "Not traceable", "Used up"]);
  h.font = { bold: true };
  for (const s of summarize(rows, stages, now)) summary.addRow([s.stage, s.total, s.open, s.closed, s.inUnit, s.expired, s.notTraceable, s.usedUp]);

  const num = (b) => b.quantity ?? null;
  const date = (iso) => (iso ? excelTime(Date.parse(iso)) : null);
  for (const key of stages) {
    const list = rows.filter((b) => b.stage === key);
    const cols = [
      ["Code", "code", 12],
      ["Name", "name", 26],
      ["Quantity", "quantity", 10],
      ["Unit", "unit", 8],
      ...(key !== "meal" ? [["Left", "left", 10]] : []),
      ...(key === "ingredient" ? [["Supplier", "supplier", 20], ["Supplier lot", "supplierLot", 14]] : []),
      ...(key !== "ingredient" ? [["Made from", "madeFrom", 24]] : []),
      ...(key !== "meal" ? [["Went into", "wentInto", 20]] : []),
      ...(key === "meal" ? [["Flight", "flight", 10], ["Special meal", "mealCode", 10]] : []),
      ["Allergens", "allergens", 22],
      ["May contain", "mayContain", 16],
      ["Halal", "halal", 16],
      ["Now in", "now", 16],
      ["Registered", "registered", 18],
      ["Use by", "useBy", 18],
      ["Status", "status", 9],
      ["Closed at", "closedAt", 18],
      ["Closed by", "closedBy", 14],
      ["Flags", "flags", 22],
    ];
    const ws = sheet(
      stageOf(key).plural,
      cols,
      list.map((b) => {
        const r = reportRow(b, unitName, now, byCode);
        return {
          ...r,
          quantity: num(b),
          unit: b.quantity_unit ?? "",
          left: key === "meal" ? null : leftOf(b),
          supplier: b.supplier ?? "",
          supplierLot: b.supplier_lot ?? "",
          flight: b.flight ?? "",
          mealCode: b.meal_code ?? "",
          registered: date(b.created_at),
          useBy: date(b.expires_at),
          status: b.active ? "open" : b.dispatched_at ? "dispatched" : "closed",
          closedAt: date(b.closed_at),
          closedBy: b.closed_by ?? "",
        };
      }),
    );
    for (const k of ["registered", "useBy", "closedAt"]) if (ws.getColumn(k)) ws.getColumn(k).numFmt = "yyyy-mm-dd hh:mm";
  }

  // What went into what: one row per link
  sheet(
    "Links",
    [
      ["Batch", "batch", 12],
      ["Batch name", "batchName", 24],
      ["Stage", "stage", 16],
      ["Made from", "input", 12],
      ["Input name", "inputName", 24],
      ["Amount used", "amount", 12],
      ["Unit", "unit", 8],
    ],
    rows.flatMap((b) =>
      (b.inputs ?? []).map((i) => ({ batch: b.code, batchName: b.name, stage: stageOf(b.stage).label, input: i.code, inputName: byCode.get(i.code)?.name ?? "", amount: i.amount ?? null, unit: byCode.get(i.code)?.quantity_unit ?? "" })),
    ),
  );

  // Scans of these batches in the period
  const codes = new Set(rows.map((b) => b.code));
  let scans = [];
  try {
    const since = periodS === null ? "" : `&since=${encodeURIComponent(new Date((now - periodS) * 1000).toISOString())}`;
    scans = (await api(`/api/assignments?limit=1000${since}`)).filter((m) => codes.has(m.batch));
  } catch {
    scans = [];
  }
  sheet(
    "Scans",
    [
      ["Time", "time", 18],
      ["Batch", "batch", 12],
      ["Name", "name", 24],
      ["Stage", "stage", 16],
      ["From", "from", 16],
      ["To", "to", 16],
      ["Scanned by", "by", 14],
    ],
    scans.map((m) => ({ time: excelTime(Date.parse(m.assigned_at)), batch: m.batch, name: m.name, stage: stageOf(m.stage).label, from: unitName(m.previous) ?? "", to: unitName(m.container) ?? "(taken out)", by: m.assigned_by })),
  ).getColumn("time").numFmt = "yyyy-mm-dd hh:mm:ss";

  const buf = await wb.xlsx.writeBuffer();
  downloadBlob(new Blob([buf], { type: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" }), `batch-report_${fileStamp(now)}.xlsx`);
  return rows.length;
}

// ---- trace report: one batch ----

// A trace tree as indented rows: [{ depth, node }]
export function flattenTree(node, depth = 0) {
  return node.children.flatMap((c) => [{ depth, node: c }, ...flattenTree(c, depth + 1)]);
}

export async function downloadTraceReport({ batch, batches, spec, now = Date.now() / 1000 }) {
  const [moves, units] = await Promise.all([
    api(`/api/assignments?batch=${encodeURIComponent(batch.code)}&limit=1000`),
    api("/api/containers?include_inactive=true").catch(() => []),
  ]);
  const unitName = unitNamer(units);
  const unitOf = (c) => units.find((u) => u.code === c);
  const stays = batchStays(moves);
  const temps = {};
  for (const s of stays) {
    const device = s.unit && unitOf(s.unit)?.device;
    if (!device) continue;
    try {
      const rows = await api(`/api/readings?device=${encodeURIComponent(device)}&since=${encodeURIComponent(new Date(s.from * 1000).toISOString())}&limit=5000`);
      temps[s.id] = stayTemps(rows, s.from, s.to, spec);
    } catch {
      temps[s.id] = { n: 0, error: true };
    }
  }

  const byCode = new Map(batches.map((b) => [b.code, b]));
  const back = traceBack(batch.code, byCode);
  const fwd = traceForward(batch.code, byCode);
  const up = treeBatches(back).map((n) => n.batch).filter(Boolean);
  const down = treeBatches(fwd).map((n) => n.batch).filter(Boolean);
  const lots = [...new Map(up.filter((b) => b.stage === "ingredient").map((b) => [b.code, b])).values()];
  const suppliers = [...new Set(lots.map((b) => b.supplier).filter(Boolean))];
  const meals = [...new Map(down.filter((b) => b.stage === "meal").map((b) => [b.code, b])).values()];
  const flights = [...new Set([...meals, ...(batch.stage === "meal" ? [batch] : [])].map((b) => b.flight).filter(Boolean))].sort();
  const gaps = [...new Map([batch, ...up].filter(missingInputs).map((b) => [b.code, b])).values()];
  const hot = stays.filter((s) => temps[s.id]?.outside > 0);
  const st = stageOf(batch.stage);

  const p = await newPdf("portrait", `Trace Report ${batch.code}`, `${st.label} ${batch.code} · ${batch.name} · generated ${fmtDateTime(now)}`);

  p.heading("The batch");
  p.table(
    ["", ""],
    [
      ["Code", batch.code],
      ["Stage", st.label],
      ["Name", batch.name],
      ["Quantity", fmtQty(batch) || "–"],
      ...(batch.stage !== "meal" && leftOf(batch) !== null ? [["Left (not linked to other batches)", `${round(leftOf(batch))} ${batch.quantity_unit ?? ""}`]] : []),
      ...(batch.stage === "ingredient" ? [["Supplier", [batch.supplier, batch.supplier_lot && `lot ${batch.supplier_lot}`].filter(Boolean).join(", ") || "–"]] : []),
      ...(batch.stage === "meal" ? [["Flight", batch.flight ?? "–"], ["Special meal", batch.meal_code ?? "none"]] : []),
      ["Allergens", tagNames((batch.contains_all ?? []).filter(isAllergen)) || "none recorded"],
      ["May contain", tagNames(batch.may_contain_all ?? []) || "–"],
      ["Halal", HALAL_TEXT[batch.halal_status] ?? "–"],
      ...(batch.problems?.length ? [["Can't be loaded", batch.problems.map((x) => x.text).join("; ")]] : []),
      ["Registered", fmtDateTime(tsOf(batch.created_at))],
      ["Use by", batch.expires_at ? fmtDateTime(tsOf(batch.expires_at)) : "–"],
      ["Status", batch.active ? "open" : `closed ${batch.closed_at ? fmtDateTime(tsOf(batch.closed_at)) : ""}${batch.closed_by ? ` by ${batch.closed_by}` : ""}`],
      ["Flags", batchFlags(batch, now).join(", ") || "none"],
    ],
    { showHead: false, columnStyles: { 0: { fontStyle: "bold", cellWidth: 62 } } },
  );

  // Recall impact first: the question asked in a recall
  p.heading(batch.stage === "meal" ? "Flight" : "Recall impact");
  if (batch.stage === "meal") p.para(batch.flight ? `These meals are for flight ${batch.flight}.` : "No flight set for this meal batch.");
  else if (!down.length) p.para(`Not used in any ${batch.stage === "ingredient" ? "production batch" : "meal batch"} yet: a recall affects only this ${st.label.toLowerCase()}.`);
  else {
    const mealCount = meals.reduce((n, b) => n + (b.quantity_unit === "meals" ? (b.quantity ?? 0) : 0), 0);
    p.para(
      `If ${batch.code} is recalled: ${down.filter((b) => b.stage === "production").length} production batch(es), ${meals.length} meal batch(es) (${mealCount} meals)${flights.length ? `, flights ${flights.join(", ")}` : ", no flights set"}.`,
      RED,
    );
  }

  p.heading("Made from");
  if (batch.stage === "ingredient") p.para(`An ingredient lot received ${batch.supplier ? `from ${batch.supplier}` : "from a supplier"}${batch.supplier_lot ? ` (their lot ${batch.supplier_lot})` : ""}.`);
  else {
    if (gaps.length) p.para(`Incomplete: nothing is linked to ${gaps.map((b) => b.code).join(", ")}, so ingredients may be missing from this trace.`, RED);
    if (lots.length) p.para(`${lots.length} ingredient lot(s)${suppliers.length ? ` from ${suppliers.join(", ")}` : ""}.`);
    const rows = flattenTree(back);
    if (rows.length)
      p.table(
        ["Code", "Name", "Stage", "Amount used", "Supplier", "Use by"],
        rows.map(({ depth, node: n }) => [
          `${"   ".repeat(depth)}${depth ? "- " : ""}${n.code}`,
          n.batch?.name ?? "(not registered)",
          n.batch ? stageOf(n.batch.stage).label : "–",
          n.amount ? `${n.amount} ${n.batch?.quantity_unit ?? ""}` : "–",
          n.batch?.supplier ?? "–",
          n.batch?.expires_at ? fmtDateTime(tsOf(n.batch.expires_at)) : "–",
        ]),
      );
  }

  if (batch.stage !== "meal") {
    p.heading("Went into");
    const rows = flattenTree(fwd);
    if (!rows.length) p.para("Nothing yet.");
    else
      p.table(
        ["Code", "Name", "Stage", "Quantity", "Flight", "Now"],
        rows.map(({ depth, node: n }) => [
          `${"   ".repeat(depth)}${depth ? "- " : ""}${n.code}`,
          n.batch?.name ?? "(not registered)",
          n.batch ? stageOf(n.batch.stage).label : "–",
          n.batch ? fmtQty(n.batch) || "–" : "–",
          n.batch?.flight ?? "–",
          !n.batch ? "–" : n.batch.dispatched_at ? `on flight ${n.batch.flight}` : !n.batch.active ? "closed" : n.batch.container ? unitName(n.batch.container) : "not in a unit",
        ]),
      );
  }

  p.heading("Where it has been");
  if (!stays.length) p.para("Never scanned into a unit.");
  else {
    if (hot.length) p.para(`Outside ${spec.lsl} to ${spec.usl} °C in ${hot.map((s) => unitName(s.unit)).join(", ")}.`, RED);
    p.table(
      ["Unit", "From", "To", "For", "Scanned by", "Temperature (min / avg / max)", "Readings outside"],
      stays.map((s) => {
        const t = temps[s.id];
        return [
          s.unit ? unitName(s.unit) : "(taken out of units)",
          fmtDateTime(s.from),
          s.to ? fmtDateTime(s.to) : "now",
          fmtSpan((s.to ?? now) - s.from),
          s.by ?? "–",
          !s.unit ? "" : t?.n ? `${t.min.toFixed(1)} / ${t.avg.toFixed(1)} / ${t.max.toFixed(1)} °C` : unitOf(s.unit)?.device ? "no readings" : "no sensor",
          t?.n ? `${t.outside} of ${t.n}` : "–",
        ];
      }),
      {
        didParseCell: (d) => {
          if (d.section === "body" && d.column.index === 6 && /^[1-9]/.test(d.cell.raw)) d.cell.styles.textColor = RED;
        },
      },
    );
  }
  p.para(`Safe range used: ${spec.lsl} to ${spec.usl} °C (set on the Control chart page). Data from the tracking backend at ${fmtDateTime(now)}.`);
  p.finish(`trace-${batch.code}_${fileStamp(now)}.pdf`);
}
