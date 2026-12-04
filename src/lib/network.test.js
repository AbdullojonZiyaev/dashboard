import { describe, expect, it } from "vitest";
import { networkStats, quality, resetText } from "./network.js";

const t0 = Date.parse("2026-12-01T10:00:00Z");
const at = (min) => new Date(t0 + min * 60e3).toISOString();
// one message a minute
const msg = (i, over = {}) => ({ id: i, device: "D1", received_at: at(i), rssi: -55, seq: i, uptime_s: 100 + i * 60, free_heap: 215000, last_send_ms: 800, wifi_reconnects: 0, reset_reason: "POWER_ON", ...over });

describe("network stats", () => {
  it("a clean hour: nothing lost, good", () => {
    const s = networkStats(Array.from({ length: 60 }, (_, i) => msg(i)));
    expect(s).toMatchObject({ count: 60, lost: 0, duplicates: 0, lossPct: 0, lossMethod: "seq", reconnects: 0, restarts: [] });
    expect(s.rssi).toEqual({ last: -55, avg: -55, min: -55 });
    expect(s.quality.level).toBe("good");
  });
  it("gaps in the message number are lost messages; repeats are duplicates", () => {
    const rows = [0, 1, 2, 5, 6, 6, 7, 10].map((n) => msg(n));
    const s = networkStats(rows);
    expect(s.lost).toBe(4);
    expect(s.duplicates).toBe(1);
    expect(s.lossPct).toBeCloseTo((4 / 11) * 100);
    expect(s.quality.level).toBe("poor");
  });
  it("a restart starts the count again and records why", () => {
    const rows = [msg(0), msg(1), msg(2, { wifi_reconnects: 2 }), msg(3, { seq: 0, uptime_s: 5, reset_reason: "BROWNOUT", wifi_reconnects: 0 }), msg(4, { seq: 1, uptime_s: 65, reset_reason: "BROWNOUT", wifi_reconnects: 1 })];
    const s = networkStats(rows);
    expect(s.lost).toBe(0);
    expect(s.restarts).toEqual([{ at: Date.parse(at(3)) / 1000, reason: "BROWNOUT" }]);
    expect(s.reconnects).toBe(3);
    expect(s.resetReason).toBe("BROWNOUT");
    expect(s.quality.reasons).toContain("restarted after a fault");
  });
  it("without message numbers, losses are estimated from the gaps", () => {
    const rows = [0, 1, 2, 3, 6, 7, 8, 9, 10, 11].map((n) => ({ id: n, device: "D1", received_at: at(n), temperature: 20 }));
    const s = networkStats(rows);
    expect(s).toMatchObject({ lossMethod: "estimate", lost: 2 });
    expect(s.quality.level).toBe("unknown"); // nothing reported about the network itself
    // a burst (readings ms apart) or too few: no guess
    const burst = Array.from({ length: 12 }, (_, i) => ({ id: i, received_at: new Date(t0 + i * 20).toISOString() }));
    expect(networkStats([...burst, { id: 99, received_at: at(60) }]).lossMethod).toBeNull();
    expect(networkStats(rows.slice(0, 5)).lossMethod).toBeNull();
  });
  it("weak signal and slow sends", () => {
    expect(networkStats(Array.from({ length: 10 }, (_, i) => msg(i, { rssi: -84 }))).quality.level).toBe("poor");
    const s = networkStats(Array.from({ length: 20 }, (_, i) => msg(i, { rssi: -72, last_send_ms: i === 19 ? 2000 : 900 })));
    expect(s.send).toMatchObject({ last: 2000, max: 2000 });
    expect(s.quality.level).toBe("fair");
  });
  it("words", () => {
    expect(resetText("BROWNOUT")).toBe("power dip");
    expect(resetText("SOMETHING_NEW")).toBe("something new");
    expect(quality(null).label).toBe("Not reported");
    expect(networkStats([])).toBeNull();
  });
});
