import { describe, expect, it } from "vitest";
import { batchStays, byFlight, classify, contents, fmtQty, historyCsv, missingInputs, nextCode, parseScan, qrText, stayTemps, traceBack, traceForward, treeBatches } from "./tracking.js";

const batches = [
  { code: "B-1042", name: "Biryani", stage: "meal", quantity: 120, container: "T-07", assigned_at: "2026-11-29T10:00:00Z" },
  { code: "B-1043", name: "Pasta", stage: "meal", quantity: 80, container: null },
  { code: "X-1", name: "Odd", stage: "meal", quantity: null, container: "T-07", assigned_at: "2026-11-29T11:00:00Z" },
];
const units = [
  { code: "T-07", name: "Truck T-07", kind: "truck", device: "C05" },
  { code: "FR-2", name: "Fridge 2", kind: "fridge", device: null },
  { code: "X-1", name: "Clash", kind: "other", device: null },
];

describe("QR codes", () => {
  it("label links round-trip", () => {
    expect(parseScan(qrText("batch", "B-1042", "https://srv/"))).toEqual({ type: "batch", code: "B-1042" });
    expect(parseScan(qrText("unit", "T-07", "https://srv/"))).toEqual({ type: "unit", code: "T-07" });
  });
  it("accepts prefixed and plain codes, rejects junk", () => {
    expect(parseScan("unit: fr-2")).toEqual({ type: "unit", code: "FR-2" });
    expect(parseScan(" b-1043 ")).toEqual({ type: null, code: "B-1043" });
    expect(parseScan("https://example.com/something")).toBeNull();
    expect(parseScan("")).toBeNull();
  });
  it("classifies against the registered lists", () => {
    expect(classify(parseScan("B-1042"), batches, units)).toMatchObject({ type: "batch" });
    expect(classify(parseScan("t-07"), batches, units)).toMatchObject({ type: "unit" });
    expect(classify(parseScan("BATCH:B-9"), batches, units).error).toMatch(/not registered/);
    expect(classify(parseScan("X-1"), batches, units).error).toMatch(/both/);
    expect(classify(parseScan("UNIT:X-1"), batches, units)).toMatchObject({ type: "unit" });
    expect(classify(null, batches, units).error).toBeTruthy();
  });
});

describe("contents", () => {
  it("groups batches per unit, newest first, with the sensor reading", () => {
    const { units: list, loose } = contents({ units, batches, devices: [{ device: "C05", temperature: 4.1 }] });
    const truck = list.find((u) => u.code === "T-07");
    expect(truck.batches.map((b) => b.code)).toEqual(["X-1", "B-1042"]);
    expect(truck.meals).toBe(120);
    expect(truck.sensor.temperature).toBe(4.1);
    expect(list[0].kind).toBe("truck");
    expect(loose.map((b) => b.code)).toEqual(["B-1043"]);
  });
});


describe("batch history", () => {
  const moves = [
    { id: 3, container: "T-07", previous: "TR-104", assigned_at: "2026-11-29T12:00:00Z", assigned_by: "Ali" },
    { id: 1, container: "CR-1", previous: null, assigned_at: "2026-11-29T10:00:00Z", assigned_by: "Ali" },
    { id: 2, container: "TR-104", previous: "CR-1", assigned_at: "2026-11-29T11:00:00Z", assigned_by: "Sara" },
  ];
  it("turns scans into stays, oldest first, the last one open", () => {
    const s = batchStays(moves);
    expect(s.map((x) => x.unit)).toEqual(["CR-1", "TR-104", "T-07"]);
    expect(s[0].to).toBe(s[1].from);
    expect(s[1].to - s[1].from).toBe(3600);
    expect(s[2].to).toBeNull();
    expect(s[1].by).toBe("Sara");
  });
  it("summarises the temperature during a stay", () => {
    const r = [21, 22, 26, 19].map((t, i) => ({ received_at: `2026-11-29T10:${10 + i * 10}:00Z`, temperature: t }));
    r.push({ received_at: "2026-11-29T11:30:00Z", temperature: 99 }); // after the stay
    const from = Date.parse("2026-11-29T10:00:00Z") / 1000;
    const t = stayTemps(r, from, from + 3600, { lsl: 20, usl: 25 });
    expect(t).toMatchObject({ n: 4, min: 19, max: 26, avg: 22, outside: 2 });
    expect(stayTemps([], from, null).n).toBe(0);
  });
  it("exports CSV safely", () => {
    const csv = historyCsv({ code: "B-1", name: "=cmd, \"x\"" }, batchStays(moves), (c) => c);
    expect(csv.split("\n")).toHaveLength(4);
    expect(csv).toContain(`"'=cmd, ""x"""`);
  });
});

describe("three stages", () => {
  const list = [
    { code: "L-1", stage: "ingredient", name: "Chicken breast", quantity: 20, quantity_unit: "kg", inputs: [], used_in: ["P-1"] },
    { code: "L-2", stage: "ingredient", name: "Rice", quantity: 25.5, quantity_unit: "kg", inputs: [], used_in: ["P-2"] },
    { code: "P-1", stage: "production", name: "Grilled chicken", inputs: [{ code: "L-1", amount: 18 }], used_in: ["M-1", "M-2"] },
    { code: "P-2", stage: "production", name: "Rice", inputs: [{ code: "L-2", amount: null }], used_in: ["M-1"] },
    { code: "P-3", stage: "production", name: "Sauce", inputs: [], used_in: [] },
    { code: "M-1", stage: "meal", name: "Chicken & rice", quantity: 120, quantity_unit: "meals", flight: "EK001", inputs: [{ code: "P-1" }, { code: "P-2" }], used_in: [] },
    { code: "M-2", stage: "meal", name: "Chicken wrap", quantity: 40, quantity_unit: "meals", flight: "EK002", inputs: [{ code: "P-1" }], used_in: [] },
    { code: "M-9", stage: "meal", name: "Spare", quantity: 5, quantity_unit: "meals", flight: null, inputs: [], used_in: [] },
  ];
  const byCode = new Map(list.map((b) => [b.code, b]));

  it("formats quantities", () => {
    expect(fmtQty(list[0])).toBe("20 kg");
    expect(fmtQty(list[1])).toBe("25.5 kg");
    expect(fmtQty({ quantity: null })).toBe("");
    expect(fmtQty({ quantity: 1 / 3, quantity_unit: "L" })).toBe("0.33 L");
  });

  it("suggests the next free code per stage", () => {
    expect(nextCode("ingredient", list)).toBe("L-3");
    expect(nextCode("meal", list)).toBe("M-10");
    expect(nextCode("production", [])).toBe("P-1");
  });

  it("flags production and meal batches with nothing linked", () => {
    expect(missingInputs(byCode.get("P-3"))).toBe(true);
    expect(missingInputs(byCode.get("M-1"))).toBe(false);
    expect(missingInputs(byCode.get("L-1"))).toBe(false);
  });

  it("traces a meal back to its ingredient lots", () => {
    const t = traceBack("M-1", byCode);
    expect(t.children.map((c) => c.code)).toEqual(["P-1", "P-2"]);
    expect(t.children[0].children[0]).toMatchObject({ code: "L-1", amount: 18 });
    expect(treeBatches(t).map((n) => n.code)).toEqual(["P-1", "L-1", "P-2", "L-2"]);
  });

  it("traces a lot forward to the meals and flights it went into", () => {
    const t = traceForward("L-1", byCode);
    const meals = treeBatches(t).filter((n) => n.batch?.stage === "meal");
    expect(meals.map((n) => n.batch.flight)).toEqual(["EK001", "EK002"]);
  });

  it("survives links to unknown or looping batches", () => {
    const bad = new Map([
      ["A", { code: "A", inputs: [{ code: "B" }, { code: "GONE" }] }],
      ["B", { code: "B", inputs: [{ code: "A" }] }],
    ]);
    const t = traceBack("A", bad);
    expect(t.children[1].batch).toBeNull();
    expect(treeBatches(t)).toHaveLength(3);
  });

  it("groups meal batches by flight, no flight last", () => {
    const g = byFlight(list);
    expect(g.map((f) => f.flight)).toEqual(["EK001", "EK002", null]);
    expect(g[0].meals).toBe(120);
  });

  it("counts only meal batches as meals in a unit", () => {
    const { units } = contents({ units: [{ code: "CR-1", name: "Cold room", kind: "cold_room" }], batches: [{ ...list[0], container: "CR-1" }, { ...list[5], container: "CR-1" }] });
    expect(units[0].meals).toBe(120);
  });
});
