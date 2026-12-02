import { describe, expect, it } from "vitest";
import { liveAlerts, typicalInterval } from "./liveAlerts.js";

const now = Date.parse("2026-12-01T12:00:00Z") / 1000;
const iso = (s) => new Date((now - s) * 1000).toISOString();
const spec = { lsl: 20, usl: 25 };
const units = [{ code: "CR-1", name: "Cold Room 1", kind: "cold_room", device: "C05" }];
const batches = [
  { code: "B-1", name: "Biryani", stage: "meal", quantity: 120, container: "CR-1", assigned_at: iso(7200) },
  { code: "B-2", name: "Pasta", stage: "meal", quantity: 80, container: null },
];
// one reading a minute; the last `hot` minutes at 27 °C
const readings = (hot, minutes = 60) => Array.from({ length: minutes }, (_, i) => ({ device: "C05", temperature: i >= minutes - hot ? 27 : 22, received_at: iso((minutes - 1 - i) * 60) }));
const device = (t, agoS = 0) => [{ device: "C05", temperature: t, last_seen: iso(agoS) }];

describe("live alerts", () => {
  it("none while the reading is inside the limits", () => {
    expect(liveAlerts({ devices: device(22), readings: readings(0), units, batches, spec, now })).toEqual([]);
  });
  it("Act now when the reading goes over USL, with the start and the batches inside", () => {
    const [a] = liveAlerts({ devices: device(27), readings: readings(5), units, batches, spec, now });
    expect(a).toMatchObject({ id: "live:C05:temp", kind: "temp", severity: "critical", live: true, place: "Cold Room 1", since: now - 4 * 60 });
    expect(a.sentence).toBe("Cold Room 1 is too warm (27.0 °C) for 4 min · 1 batch inside");
    expect(a.liveBatches.map((b) => b.code)).toEqual(["B-1"]);
    expect(a.history.length).toBe(60);
  });
  it("too cold under LSL; follows the limits", () => {
    expect(liveAlerts({ devices: device(18), readings: [], units, batches, spec, now })[0].title).toBe("Too cold");
    expect(liveAlerts({ devices: device(27), readings: [], units, batches, spec: { lsl: 20, usl: 30 }, now })).toEqual([]);
  });
  it("a quiet sensor in a unit: no data (Act now with batches inside), not a temperature alert", () => {
    const [a, ...rest] = liveAlerts({ devices: device(27, 3600), readings: readings(0).map((r) => ({ ...r, received_at: iso(3600 + 60 * Number(r.received_at.slice(14, 16))) })), units, batches, spec, now });
    expect(rest).toEqual([]);
    expect(a).toMatchObject({ id: "live:C05:offline", severity: "critical" });
    expect(a.sentence).toMatch(/has sent no data for 1 h/);
  });
  it("no 'no data' alert for sensors not fitted to a unit, or silent for over a week", () => {
    expect(liveAlerts({ devices: device(22, 3600), readings: [], units: [], batches: [], spec, now })).toEqual([]);
    expect(liveAlerts({ devices: device(22, 8 * 86400), readings: [], units, batches, spec, now })).toEqual([]);
  });
  it("typical interval is the median gap", () => {
    expect(typicalInterval([0, 10, 20, 30, 400])).toBe(10);
    expect(typicalInterval([0, 10])).toBeNull();
  });
});
