import { describe, expect, it } from "vitest";
import { batchFlags, flattenTree, reportRow, selectBatches, summarize } from "./batchReport.js";
import { traceForward } from "./tracking.js";

const now = Date.parse("2026-12-03T12:00:00Z") / 1000;
const iso = (h) => new Date((now + h * 3600) * 1000).toISOString();
const B = [
  { code: "L-1", stage: "ingredient", name: "Chicken", active: true, quantity: 20, quantity_unit: "kg", used_amount: 20, supplier: "Al Ain", supplier_lot: "A1", inputs: [], used_in: ["P-1"], created_at: iso(-30), expires_at: iso(-1), container: "FR-1" },
  { code: "L-2", stage: "ingredient", name: "Rice", active: false, quantity: 10, quantity_unit: "kg", used_amount: 4, inputs: [], used_in: [], created_at: iso(-400), closed_at: iso(-2), closed_by: "Admin" },
  { code: "P-1", stage: "production", name: "Grilled chicken", active: true, inputs: [{ code: "L-1", amount: 20 }], used_in: ["M-1"], created_at: iso(-20), expires_at: iso(10) },
  { code: "P-2", stage: "production", name: "Salad", active: true, inputs: [], used_in: [], created_at: iso(-5) },
  { code: "M-1", stage: "meal", name: "Chicken meal", active: true, quantity: 120, quantity_unit: "meals", flight: "EK202", inputs: [{ code: "P-1", amount: null }], used_in: [], created_at: iso(-2) },
];

describe("batch report", () => {
  it("picks the stages, period and open/closed asked for, lots first", () => {
    expect(selectBatches(B, { stages: ["ingredient", "meal"], now }).map((b) => b.code)).toEqual(["L-1", "M-1"]);
    expect(selectBatches(B, { stages: ["ingredient"], includeClosed: true, now }).map((b) => b.code)).toEqual(["L-1", "L-2"]);
    expect(selectBatches(B, { stages: ["ingredient"], includeClosed: true, periodS: 7 * 86400, now }).map((b) => b.code)).toEqual(["L-1"]);
    expect(selectBatches(B, { stages: ["production"], periodS: 86400, now }).map((b) => b.code)).toEqual(["P-1", "P-2"].reverse());
  });
  it("flags problems", () => {
    expect(batchFlags(B[0], now)).toEqual(["expired", "used up"]);
    expect(batchFlags(B[2], now)).toEqual(["use-by within 24 h"]);
    expect(batchFlags(B[3], now)).toEqual(["not traceable"]);
    expect(batchFlags(B[1], now)).toEqual(["closed"]);
  });
  it("describes a row and sums up per stage", () => {
    const r = reportRow(B[0], (c) => (c === "FR-1" ? "Fridge 1" : c), now);
    expect(r).toMatchObject({ quantity: "20 kg", left: "0 kg", supplier: "Al Ain, lot A1", wentInto: "P-1", now: "Fridge 1" });
    expect(reportRow(B[3], (c) => c, now).madeFrom).toBe("NOTHING LINKED");
    expect(reportRow(B[1], (c) => c, now).closed).toMatch(/by Admin/);
    const s = summarize(selectBatches(B, { stages: ["ingredient", "production"], includeClosed: true, now }), ["ingredient", "production"], now);
    expect(s[0]).toMatchObject({ total: 2, open: 1, closed: 1, inUnit: 1, expired: 1, usedUp: 1 });
    expect(s[1]).toMatchObject({ total: 2, notTraceable: 1 });
  });
  it("flattens a trace tree with depth", () => {
    const byCode = new Map(B.map((b) => [b.code, b]));
    expect(flattenTree(traceForward("L-1", byCode)).map((r) => `${r.depth}:${r.node.code}`)).toEqual(["0:P-1", "1:M-1"]);
  });
});
