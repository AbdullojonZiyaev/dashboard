// Alerts from the live backend sensors, in the same shape as the simulated ones (see alerts.js),
// so they appear on the bell, the Alerts page, the Home banner and the wall screen.
//
//   temp     the latest reading is outside the live USL / LSL (Control chart page)  -> Act now
//   offline  a sensor fitted to a unit has gone quiet                             -> Check soon,
//            Act now when batches are inside
//
// Live alerts use real time (the simulated data has its own clock): `live: true` tells the
// pages to measure "started 5 min ago" against the real clock.

import { useEffect, useMemo, useState } from "react";
import { BACKEND_SENSOR, useLiveSpec } from "./backend.js";
import { api, contents, tsOf } from "./tracking.js";
import { fmtSpan } from "./format.js";

export const LIVE = {
  windowS: 6 * 3600, // readings looked at to find when a problem started
  offlineMinS: 5 * 60, // quiet for at least this long ...
  offlineIntervals: 5, // ... and this many usual intervals: no data
  offlineMaxS: 7 * 86400, // older than this: a sensor no longer in use, not an alert
  pollMs: 15000,
};

// Usual time between readings: the median gap
export function typicalInterval(times) {
  if (times.length < 3) return null;
  const s = times.slice().sort((a, b) => a - b);
  const gaps = s.slice(1).map((t, i) => t - s[i]).sort((a, b) => a - b);
  return gaps[Math.floor(gaps.length / 2)];
}

// devices: /api/devices rows. readings: /api/readings rows (any order). units / batches: tracking lists.
export function liveAlerts({ devices = [], readings = [], units = [], batches = [], spec, now }) {
  const out = [];
  const { units: withContents } = contents({ units, batches, devices });
  const byDevice = new Map();
  for (const r of readings) {
    if (!byDevice.has(r.device)) byDevice.set(r.device, []);
    byDevice.get(r.device).push({ ts: tsOf(r.received_at), t: r.temperature });
  }

  for (const d of devices) {
    const fitted = withContents.filter((u) => u.device === d.device);
    const place = fitted.length ? fitted.map((u) => u.name).join(", ") : `Sensor ${d.device}`;
    const inside = fitted.flatMap((u) => u.batches.map((b) => ({ ...b, unitName: u.name })));
    const meals = fitted.reduce((n, u) => n + u.meals, 0);
    const insideText = inside.length ? ` · ${inside.length} ${inside.length === 1 ? "batch" : "batches"} inside` : "";
    const hist = (byDevice.get(d.device) ?? []).sort((a, b) => a.ts - b.ts);
    const last = tsOf(d.last_seen);
    const quiet = now - last;
    const interval = typicalInterval(hist.map((p) => p.ts));
    const offlineAfter = Math.max(LIVE.offlineMinS, (interval ?? 60) * LIVE.offlineIntervals);
    const base = {
      live: true,
      liveDevice: d.device,
      place,
      device: place,
      units: fitted.map((u) => u.code),
      liveBatches: inside,
      history: hist.filter((p) => p.ts >= now - 3600).map((p) => ({ ts: p.ts, [`t:${BACKEND_SENSOR}`]: p.t })),
      steps: [],
    };

    // Quiet sensor: only for sensors fitted to a unit (others are test devices)
    if (fitted.length && quiet > offlineAfter && quiet < LIVE.offlineMaxS) {
      out.push({
        ...base,
        id: `live:${d.device}:offline`,
        kind: "offline",
        severity: inside.length ? "critical" : "warning",
        title: "No data received",
        sentence: `${place} has sent no data for ${fmtSpan(quiet)}${insideText}`,
        detail: `Sensor ${d.device} last reported ${d.temperature?.toFixed(1)} °C.${interval ? ` It usually reports every ${fmtSpan(interval)}.` : ""}`,
        since: last,
        steps: ["Check the sensor is switched on and connected to Wi-Fi", inside.length ? "Check the food's temperature by hand until data comes back" : "Data will appear again when it reconnects"],
      });
      continue; // its last temperature is old news
    }

    const t = d.temperature;
    if (!spec || !Number.isFinite(t) || (t <= spec.usl && t >= spec.lsl)) continue;
    const warm = t > spec.usl;
    // Start of this excursion: walk back while the readings stay outside
    let since = last;
    for (let i = hist.length - 1; i >= 0; i--) {
      if (hist[i].t <= spec.usl && hist[i].t >= spec.lsl) break;
      since = hist[i].ts;
    }
    // Outside since the first reading looked at: it started even earlier
    const longer = hist.length > 0 && since === hist[0].ts && hist[0].ts < now - LIVE.windowS + 600;
    out.push({
      ...base,
      id: `live:${d.device}:temp`,
      kind: "temp",
      severity: "critical",
      title: warm ? "Too warm" : "Too cold",
      sentence: `${place} is too ${warm ? "warm" : "cold"} (${t.toFixed(1)} °C) for ${longer ? "over " : ""}${fmtSpan(now - since)}${insideText}`,
      detail: `Sensor ${d.device}. Specification limits ${spec.lsl}–${spec.usl} °C (set on the Control chart page).${meals ? ` ${meals} meals inside.` : ""}`,
      since,
      steps: warm
        ? [`Move the food to a unit that is within ${spec.lsl}–${spec.usl} °C`, "Check the door is closed and the cooling is running", "Ask QA whether the batches inside must be put on hold"]
        : ["Check the cooling setting: the food may freeze", "Ask QA whether the batches inside are still usable"],
    });
  }
  return out;
}

// Polls the backend and returns the live alerts. Empty when the backend can't be reached.
export function useLiveAlerts() {
  const [spec] = useLiveSpec();
  const [data, setData] = useState(null);
  const [now, setNow] = useState(() => Date.now() / 1000);
  useEffect(() => {
    let stop = false;
    const load = async () => {
      try {
        const since = new Date(Date.now() - LIVE.windowS * 1000).toISOString();
        const [devices, readings, units, batches] = await Promise.all([
          api("/api/devices"),
          api(`/api/readings?since=${encodeURIComponent(since)}&limit=5000`),
          api("/api/containers").catch(() => []),
          api("/api/batches").catch(() => []),
        ]);
        if (!stop) {
          setData({ devices, readings, units, batches });
          setNow(Date.now() / 1000);
        }
      } catch {
        if (!stop) setData(null);
      }
    };
    load();
    const t = setInterval(load, LIVE.pollMs);
    return () => {
      stop = true;
      clearInterval(t);
    };
  }, []);
  return useMemo(() => (data ? liveAlerts({ ...data, spec, now }) : []), [data, spec.lsl, spec.usl, now]); // eslint-disable-line react-hooks/exhaustive-deps
}
