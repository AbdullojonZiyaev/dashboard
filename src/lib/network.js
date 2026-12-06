// Network quality and node health of one live sensor, from its readings (GET /api/readings).
// Each reading may carry (all optional; older firmware sends none of them):
//   rssi            Wi-Fi signal in dBm                last_send_ms     how long the previous send took
//   seq             message number since boot          wifi_reconnects  Wi-Fi reconnections since boot
//   uptime_s        seconds since boot                 free_heap        free memory in bytes
//   reset_reason    why the node last started (POWER_ON, BROWNOUT, PANIC, WATCHDOG, ...)
//   queued / queue_size  sent from the node's buffer / readings still waiting there
//   time_synced     the node's clock was set (NTP)     min_free_heap    lowest free memory since boot
//   send_failures   failed uploads since boot
// and, in the first message after a boot or a Wi-Fi reconnect only:
//   firmware_version, boot_count, bssid and channel (access point), chip_model, chip_revision, mac
// Readings are ordered by when they were taken (measured_at), so buffered ones fall in place.

import { signalInfo } from "./describe.js";
import { readingTs, tsOf } from "./tracking.js";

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
const LATE_S = 60; // arrived this much after it was taken: sent late

// rows: readings of one device, any order. Returns null when there are none.
export function networkStats(rows) {
  const rs = rows.map((r) => ({ ...r, ts: readingTs(r) })).filter((r) => Number.isFinite(r.ts)).sort((a, b) => a.ts - b.ts || (a.id ?? 0) - (b.id ?? 0));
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

  // Counters since boot (Wi-Fi reconnections, failed sends): their rise within each boot
  const rise = (field) => {
    let total = null;
    for (const boot of boots) {
      const c = boot.map((r) => num(r[field])).filter((v) => v !== null);
      if (c.length) total = (total ?? 0) + (c[c.length - 1] - c[0]) + (boot === boots[0] ? 0 : c[0]);
    }
    return total;
  };
  const reconnects = rise("wifi_reconnects");
  const sendFailures = rise("send_failures");

  const rssi = rs.map((r) => num(r.rssi)).filter((v) => v !== null);
  const send = rs.map((r) => num(r.last_send_ms)).filter((v) => v !== null);
  const heap = rs.map((r) => num(r.free_heap)).filter((v) => v !== null);
  const lowestHeap = rs.map((r) => num(r.min_free_heap)).filter((v) => v !== null);
  // Sent only after a boot or reconnect: the newest value in the window (null if none)
  const newest = (field) => {
    for (let i = rs.length - 1; i >= 0; i--) if (rs[i][field] != null) return rs[i][field];
    return null;
  };
  const accessPoints = new Set(rs.map((r) => r.bssid).filter(Boolean));
  // Buffer: readings that arrived later than they were taken, and how far behind
  const late = rs.filter((r) => r.queued === true || (r.received_at && tsOf(r.received_at) - r.ts > LATE_S));
  const delays = late.map((r) => tsOf(r.received_at) - r.ts).filter((d) => Number.isFinite(d) && d >= 0);
  const queues = rs.map((r) => num(r.queue_size)).filter((v) => v !== null);
  // The queue left now: from the reading that arrived last (ties: the one stored last)
  const arrivedAfter = (r, a) => tsOf(r.received_at) > tsOf(a.received_at) || (tsOf(r.received_at) === tsOf(a.received_at) && (r.id ?? 0) > (a.id ?? 0));
  const newestArrival = rs.reduce((a, r) => (arrivedAfter(r, a) ? r : a), rs[0]);
  // Timed on arrival: the node said its clock wasn't set, or it sent an implausible time
  const unsynced = rs.filter((r) => r.time_synced === false).length;
  const wrongClock = rs.filter((r) => r.device_time && r.time_source === "server" && r.time_synced !== false).length;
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
    sendFailures,
    restarts,
    resetReason: last.reset_reason ?? null,
    uptime: num(last.uptime_s),
    heap: heap.length || lowestHeap.length ? { last: num(last.free_heap), min: Math.min(...heap, ...lowestHeap) } : null,
    node: {
      firmware: newest("firmware_version"),
      bootCount: num(newest("boot_count")),
      bssid: newest("bssid"),
      channel: num(newest("channel")),
      accessPoints: accessPoints.size,
      chip: newest("chip_model"),
      chipRevision: num(newest("chip_revision")),
      mac: newest("mac"),
    },
    buffer: {
      late: late.length,
      maxDelay: delays.length ? Math.max(...delays) : null,
      queueNow: num(newestArrival.queue_size),
      queueMax: queues.length ? Math.max(...queues) : null,
    },
    wrongClock,
    unsynced,
  };
  s.quality = quality(s);
  return s;
}

// Overall verdict: good / fair / poor, with the reasons for anything less than good
export function quality(s) {
  if (!s) return { level: "unknown", label: "Not reported", reasons: [] };
  const poor = [];
  const fair = [];
  if (s.unsynced) fair.push(`node clock not set (${s.unsynced} ${s.unsynced === 1 ? "reading" : "readings"} timed on arrival)`);
  if (s.wrongClock) fair.push(`node clock wrong (${s.wrongClock} ${s.wrongClock === 1 ? "reading" : "readings"} timed on arrival)`);
  if (s.buffer?.queueNow > 0) fair.push(`${s.buffer.queueNow} readings still waiting on the node`);
  if (!s.rssi && !s.send && s.lossMethod !== "seq" && !fair.length) return { level: "unknown", label: "Not reported", reasons: [] };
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

// Chip revision as the newer ESP32 core reports it: 301 means v3.1 (older cores send 3)
export const chipRevText = (r) => (Number.isFinite(r) ? (r >= 100 ? `v${Math.floor(r / 100)}.${r % 100}` : `v${r}`) : null);

export const signalWord = (rssi) => signalInfo(rssi).label;
