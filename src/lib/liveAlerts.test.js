import { describe, expect, it } from "vitest";
import { liveAlerts } from "./liveAlerts.js";
import { isFault, statusLabel } from "./backend.js";

const now = Date.parse("2026-12-01T12:00:00Z") / 1000;
const iso = (s) => new Date((now - s) * 1000).toISOString();
const units = [{ code: "CR-1", name: "Cold Room 1", kind: "cold_room", device: "C05" }];
const batches = [
  { code: "B-1", name: "Biryani", stage: "meal", quantity: 120, container: "CR-1", assigned_at: iso(7200), active: true },
  { code: "B-2", name: "Pasta", stage: "meal", quantity: 80, container: null, active: true },
];
const devices = [{ device: "C05", temperature: 27, last_seen: iso(0) }];
// one reading a minute for two hours
const readings = Array.from({ length: 120 }, (_, i) => ({ device: "C05", temperature: 22, received_at: iso((119 - i) * 60) }));
// a backend alert row
const row = (over = {}) => ({
  id: 7, device: "C05", kind: "warm", started_at: iso(240), ended_at: null, lsl: 20, usl: 25, last_value: 27, worst_value: 28.5, readings: 5,
  units: ["CR-1"], batches: ["B-1"], handled_at: null, handled_by: null, action: null, note: null, ...over,
});
const run = (rows) => liveAlerts({ rows, devices, readings, units, batches, now });

describe("live alerts (stored in the backend)", () => {
  it("an open temperature alert: Act now, with its start, unit name and the batches inside", () => {
    const { open, ended } = run([row()]);
    expect(ended).toEqual([]);
    expect(open[0]).toMatchObject({ id: "live:7", alertId: 7, kind: "temp", severity: "critical", live: true, place: "Cold Room 1", since: now - 240, handled: null });
    expect(open[0].sentence).toBe("Cold Room 1 is too warm (27.0 °C) for 4 min · 1 batch inside");
    expect(open[0].detail).toContain("Warmest reading 28.5 °C, 5 readings outside the safe range (20–25 °C when it started)");
    expect(open[0].liveBatches.map((b) => [b.code, b.name, b.unitName])).toEqual([["B-1", "Biryani", "Cold Room 1"]]);
    expect(open[0].history.length).toBe(61); // the last hour
  });
  it("an ended alert goes to ended, worded in the past with the worst value", () => {
    const { open, ended } = run([row({ kind: "cold", ended_at: iso(60), worst_value: 17.2 })]);
    expect(open).toEqual([]);
    expect(ended[0].endedAt).toBe(now - 60);
    expect(ended[0].sentence).toBe("Cold Room 1 was too cold for 3 min (down to 17.2 °C) · 1 batch was inside");
  });
  it("what was done comes from the backend, with who did it", () => {
    const [a] = run([row({ handled_at: iso(30), handled_by: "Ali", action: "Moved the meals", note: "to TR-2" })]).open;
    expect(a.handled).toEqual({ at: now - 30, by: "Ali", note: "Moved the meals. to TR-2" });
    expect(run([row({ handled_at: iso(30), handled_by: "Ali", action: "Moved the meals" })]).open[0].handled.note).toBe("Moved the meals");
  });
  it("no data: Act now with batches inside, Check soon without; hides the stale temperature alert", () => {
    const { open } = run([row({ id: 8, kind: "offline", started_at: iso(900), last_value: null }), row()]);
    expect(open.map((a) => a.id)).toEqual(["live:8"]);
    expect(open[0]).toMatchObject({ kind: "offline", severity: "critical" });
    expect(open[0].sentence).toBe("Cold Room 1 has sent no data for 15 min · 1 batch inside");
    expect(run([row({ kind: "offline", batches: [] })]).open[0].severity).toBe("warning");
  });
  it("a sensor on no unit is named by its ID; unknown batch codes still show", () => {
    const [a] = run([row({ units: [], batches: ["X-9"] })]).open;
    expect(a.place).toBe("Sensor C05");
    expect(a.liveBatches[0]).toMatchObject({ code: "X-9", name: "X-9" });
  });
  it("sensor error: worded with the status and the last good reading, hides the stale temperature alert", () => {
    const devs = [{ device: "C05", status: "SENSOR_ERROR", temperature: null, last_ok_temperature: 21.5, last_ok_at: iso(600), last_seen: iso(0) }];
    const err = row({ id: 9, kind: "sensor_error", status: "SENSOR_ERROR", started_at: iso(300), readings: 5, last_value: null });
    const { open } = liveAlerts({ rows: [err, row()], devices: devs, readings, units, batches, now });
    expect(open.map((a) => a.id)).toEqual(["live:9"]);
    expect(open[0]).toMatchObject({ kind: "sensor_error", severity: "critical", title: "Sensor error" });
    expect(open[0].sentence).toBe("Cold Room 1: sensor error for 5 min, no temperature · 1 batch inside");
    expect(open[0].detail).toContain("reports SENSOR_ERROR (5 reports)");
    expect(open[0].detail).toContain("Last good reading: 21.5 °C");
    const ended = liveAlerts({ rows: [{ ...err, ended_at: iso(60), batches: [] }], devices: devs, readings, units, batches, now }).ended[0];
    expect(ended.sentence).toBe("Cold Room 1 had a sensor error for 4 min");
    expect(ended.severity).toBe("warning");
  });
  it("readings without values are left out of the chart", () => {
    const withError = [...readings, { device: "C05", status: "SENSOR_ERROR", temperature: null, received_at: iso(0) }];
    expect(liveAlerts({ rows: [row()], devices, readings: withError, units, batches, now }).open[0].history.length).toBe(61);
  });
  it("status words", () => {
    expect([statusLabel("SENSOR_ERROR"), statusLabel("NORMAL"), statusLabel(undefined)]).toEqual(["Sensor error", "Normal", "Normal"]);
    expect([isFault("SENSOR_ERROR"), isFault("NORMAL"), isFault(null)]).toEqual([true, false, false]);
  });
});
