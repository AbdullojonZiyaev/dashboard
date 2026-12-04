// Network quality and node health of one live sensor, from its readings (GET /api/readings).
// Each reading may carry (all optional; older firmware sends none of them):
//   rssi            Wi-Fi signal in dBm                last_send_ms     how long the previous send took
//   seq             message number since boot          wifi_reconnects  Wi-Fi reconnections since boot
//   uptime_s        seconds since boot                 free_heap        free memory in bytes
//   reset_reason    why the node last started (POWER_ON, BROWNOUT, PANIC, WATCHDOG, ...)

import { signalInfo } from "./describe.js";
import { tsOf } from "./tracking.js";

const num = (v) => (Number.isFinite(v) ? v : null);
const avg = (xs) => (xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : null);
function pct(xs, p) {
  if (!xs.length) return null;
  const s = [...xs].sort((a, b) => a - b);
  return s[Math.min(s.length - 1, Math.ceil((p / 100) * s.length) - 1)];
}

// Why a node restarted, in words. Unknown codes are shown as sent.
export const RESETS = {
  POWER_ON: { text: "switched on", bad: false },
  EXTERNAL: { text: "reset button", bad: false },
  SOFTWARE: { text: "restarted by its software", bad: false },
  DEEP_SLEEP: { text: "woke from deep sleep", bad: false },
  BROWNOUT: { text: "power dip", bad: true },
  PANIC: { text: "software crash", bad: true },
  WATCHDOG: { text: "software froze (watchdog)", bad: true },
  UNKNOWN: { text: "unknown reason", bad: false },
};
export const resetText = (r) => (r ? (RESETS[r]?.text ?? r.replace(/_/g, " ").toLowerCase()) : null);

const ESTIMATE_MIN = { readings: 10, intervalS: 5 };

// rows: readings of one device, any order. Returns null when there are none.
export function networkStats(rows) {
  const rs = rows.map((r) => ({ ...r, ts: tsOf(r.received_at) })).filter((r) => Number.isFinite(r.ts)).sort((a, b) => a.ts - b.ts || (a.id ?? 0) - (b.id ?? 0));
  if (!rs.length) return null;
  const last = rs[rs.length - 1];

  // Boots: a new one starts when uptime or the message number goes back
  const boots = [[rs[0]]];
  for (let i = 1; i < rs.length; i++) {
    const a = rs[i - 1];
    const b = rs[i];
    const restarted = (num(a.uptime_s) !== null && num(b.uptime_s) !== null && b.uptime_s < a.uptime_s) || (num(a.seq) !== null && num(b.seq) !== null && b.seq < a.seq);
    if (restarted) boots.push([b]);
    else boots[boots.length - 1].push(b);
  }
  const restarts = boots.slice(1).map((boot) => ({ at: boot[0].ts, reason: boot[0].reset_reason ?? null }));

  // Lost messages: gaps in the message number within a boot; without it, estimated from the gaps in time
  let lost = 0;
  let duplicates = 0;
  let lossMethod = null;
  const withSeq = rs.filter((r) => num(r.seq) !== null);
  if (withSeq.length >= 2) {
    lossMethod = "seq";
    for (const boot of boots) {
      const s = boot.filter((r) => num(r.seq) !== null);
      for (let i = 1; i < s.length; i++) {
        const d = s[i].seq - s[i - 1].seq;
        if (d === 0) duplicates++;
        else if (d > 1) lost += d - 1;
      }
    }
  } else if (rs.length >= ESTIMATE_MIN.readings) {
    // Only for a steady sender (at least 5 s apart); otherwise "too few to tell"
    const gaps = rs.slice(1).map((r, i) => r.ts - rs[i].ts).filter((g) => g > 0);
    const usual = pct(gaps, 50);
    if (usual >= ESTIMATE_MIN.intervalS) {
      lossMethod = "estimate";
      for (const g of gaps) if (g > usual * 1.5) lost += Math.round(g / usual) - 1;
    }
  }
  const counted = lossMethod === "seq" ? withSeq.length - duplicates : rs.length;
  const lossPct = lossMethod ? (lost / Math.max(1, counted + lost)) * 100 : null;

  // Wi-Fi reconnections: the counter's rise within each boot
  let reconnects = null;
  for (const boot of boots) {
    const c = boot.map((r) => num(r.wifi_reconnects)).filter((v) => v !== null);
    if (c.length) reconnects = (reconnects ?? 0) + (c[c.length - 1] - c[0]) + (boot === boots[0] ? 0 : c[0]);
  }

  const rssi = rs.map((r) => num(r.rssi)).filter((v) => v !== null);
  const send = rs.map((r) => num(r.last_send_ms)).filter((v) => v !== null);
  const heap = rs.map((r) => num(r.free_heap)).filter((v) => v !== null);
  const s = {
    count: rs.length,
    from: rs[0].ts,
    to: last.ts,
    rssi: rssi.length ? { last: num(last.rssi), avg: avg(rssi), min: Math.min(...rssi) } : null,
    send: send.length ? { last: num(last.last_send_ms), avg: avg(send), p95: pct(send, 95), max: Math.max(...send) } : null,
    lost,
    duplicates,
    lossPct,
    lossMethod,
    reconnects,
    restarts,
    resetReason: last.reset_reason ?? null,
    uptime: num(last.uptime_s),
    heap: heap.length ? { last: num(last.free_heap), min: Math.min(...heap) } : null,
  };
  s.quality = quality(s);
  return s;
}

// Overall verdict: good / fair / poor, with the reasons for anything less than good
export function quality(s) {
  if (!s || (!s.rssi && !s.send && s.lossMethod !== "seq")) return { level: "unknown", label: "Not reported", reasons: [] };
  const poor = [];
  const fair = [];
  if (s.rssi) {
    if (s.rssi.avg < -80) poor.push(`weak signal (${Math.round(s.rssi.avg)} dBm on average)`);
    else if (s.rssi.avg < -70) fair.push(`signal could be better (${Math.round(s.rssi.avg)} dBm)`);
  }
  if (s.lossPct !== null) {
    if (s.lossPct > 5) poor.push(`${s.lossPct.toFixed(1)} % of messages lost`);
    else if (s.lossPct > 1) fair.push(`${s.lossPct.toFixed(1)} % of messages lost`);
  }
  if (s.send?.p95 != null) {
    if (s.send.p95 > 3000) poor.push(`slow sending (${(s.send.p95 / 1000).toFixed(1)} s for the slowest 5 %)`);
    else if (s.send.p95 > 1500) fair.push(`sending is slow at times (${(s.send.p95 / 1000).toFixed(1)} s)`);
  }
  if (s.restarts.some((r) => RESETS[r.reason]?.bad)) fair.push("restarted after a fault");
  if (poor.length) return { level: "poor", label: "Poor", reasons: [...poor, ...fair] };
  if (fair.length) return { level: "fair", label: "Fair", reasons: fair };
  return { level: "good", label: "Good", reasons: [] };
}

export const signalWord = (rssi) => signalInfo(rssi).label;
