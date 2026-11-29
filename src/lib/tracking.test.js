import { describe, expect, it } from "vitest";
import { classify, contents, parseScan, qrText } from "./tracking.js";

const batches = [
  { code: "B-1042", meal: "Biryani", quantity: 120, container: "T-07", assigned_at: "2026-11-29T10:00:00Z" },
  { code: "B-1043", meal: "Pasta", quantity: 80, container: null },
  { code: "X-1", meal: "Odd", quantity: null, container: "T-07", assigned_at: "2026-11-29T11:00:00Z" },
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
