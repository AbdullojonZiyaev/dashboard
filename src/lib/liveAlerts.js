// Alerts from the live backend sensors, in the same shape as the simulated ones (see alerts.js),
// so they appear on the bell, the Alerts page, the Home banner and the wall screen.
//
// The backend raises and keeps them (GET /api/alerts), so everyone sees the same alerts and
// what was done about them:
//   warm / cold  a reading outside the shared safe range (Control chart page)  -> Act now
//   offline      a sensor fitted to a unit has gone quiet                     -> Check soon,
//                Act now when batches are inside
//   sensor_error the node reports the sensor as faulty (e.g. SENSOR_ERROR)    -> same as offline
// This file only words them and adds context: unit names, the batches, the last hour of readings.
//
// Live alerts use real time (the simulated data has its own clock): `live: true` tells the
// pages to measure "started 5 min ago" against the real clock.

import { useCallback, useEffect, useMemo, useState } from "react";
import { BACKEND_SENSOR } from "./backend.js";
import { api, contents, readingTs, tsOf } from "./tracking.js";
import { fmtDateTime, fmtSpan, plural } from "./format.js";

export const LIVE = {
  endedWindowS: 7 * 86400, // ended alerts shown under Resolved
  historyS: 3600, // readings shown with an alert
  pollMs: 15000,
};

const deg = (t) => (Number.isFinite(t) ? `${t.toFixed(1)} °C` : "–");

// rows: /api/alerts rows. devices: /api/devices. readings: /api/readings (last hour, any order).
// units / batches: tracking lists. Returns { open, ended } in the alerts.js shape.
export function liveAlerts({ rows = [], devices = [], readings = [], units = [], batches = [], now }) {
  const { units: withContents } = contents({ units, batches: batches.filter((b) => b.active !== false), devices });
  const unitByCode = new Map(units.map((u) => [u.code, u]));
  const whereNow = new Map(withContents.flatMap((u) => u.batches.map((b) => [b.code, u.name])));
  const batchByCode = new Map(batches.map((b) => [b.code, b]));
  const byDevice = new Map();
  for (const r of readings) {
    if (!byDevice.has(r.device)) byDevice.set(r.device, []);
    if (Number.isFinite(r.temperature)) byDevice.get(r.device).push({ ts: readingTs(r), [`t:${BACKEND_SENSOR}`]: r.temperature });
  }
  const deviceByName = new Map(devices.map((d) => [d.device, d]));
  for (const h of byDevice.values()) h.sort((a, b) => a.ts - b.ts);
  // A sensor that has gone quiet or reports a fault: its last temperature is old news, so its
  // temperature alert is not shown, only "no data" / "sensor error"
  const quiet = new Set(rows.filter((r) => (r.kind === "offline" || r.kind === "sensor_error") && !r.ended_at).map((r) => r.device));

  const open = [];
  const ended = [];
  for (const r of rows) {
    if (!r.ended_at && (r.kind === "warm" || r.kind === "cold") && quiet.has(r.device)) continue;
    const since = tsOf(r.started_at);
    const endedAt = tsOf(r.ended_at);
    const unitNames = (r.units ?? []).map((c) => unitByCode.get(c)?.name ?? c);
    const place = unitNames.length ? unitNames.join(", ") : `Sensor ${r.device}`;
    const inside = (r.batches ?? []).map((c) => ({ ...(batchByCode.get(c) ?? { code: c, name: c }), code: c, unitName: whereNow.get(c) ?? "" }));
    const n = inside.length;
    const insideText = n ? ` · ${n} ${n === 1 ? "batch" : "batches"} ${endedAt ? (n === 1 ? "was inside" : "were inside") : "inside"}` : "";
    const span = fmtSpan((endedAt ?? now) - since);
    const handled = r.handled_at ? { at: tsOf(r.handled_at), by: r.handled_by, note: r.note ? `${r.action}. ${r.note}` : r.action } : null;
    const base = {
      live: true,
      alertId: r.id,
      id: `live:${r.id}`,
      liveDevice: r.device,
      place,
      device: place,
      units: r.units ?? [],
      liveBatches: inside,
      history: (byDevice.get(r.device) ?? []).filter((p) => p.ts >= now - LIVE.historyS),
      since,
      endedAt,
      handled,
    };
    let a;
    if (r.kind === "sensor_error") {
      const d = deviceByName.get(r.device);
      const lastOk = d && Number.isFinite(d.last_ok_temperature) ? ` Last good reading: ${deg(d.last_ok_temperature)} at ${fmtDateTime(tsOf(d.last_ok_at))}.` : "";
      a = {
        ...base,
        kind: "sensor_error",
        severity: inside.length ? "critical" : "warning",
        title: "Sensor error",
        sentence: endedAt ? `${place} had a sensor error for ${span}${insideText}` : `${place}: sensor error for ${span}, no temperature${insideText}`,
        detail: `Sensor ${r.device} reports ${r.status ?? "an error"} (${plural(r.readings, "report")}) and sends no temperature or humidity.${lastOk}${endedAt ? " It is reading normally again." : ""}`,
        steps: ["Check the sensor's cable and connector on the node", "Restart the node; replace the sensor if the error stays", inside.length ? "Check the food's temperature by hand until readings come back" : "Readings will appear again when the sensor works"],
      };
    } else if (r.kind === "offline") {
      a = {
        ...base,
        kind: "offline",
        severity: inside.length ? "critical" : "warning",
        title: "No data received",
        sentence: endedAt ? `${place} sent no data for ${span}${insideText}` : `${place} has sent no data for ${span}${insideText}`,
        detail: `Sensor ${r.device} stopped sending at ${new Date(since * 1000).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })}.${endedAt ? " Data came back." : ""}`,
        steps: ["Check the sensor is switched on and connected to Wi-Fi", inside.length ? "Check the food's temperature by hand until data comes back" : "Data will appear again when it reconnects"],
      };
    } else {
      const warm = r.kind === "warm";
      const range = Number.isFinite(r.lsl) && Number.isFinite(r.usl) ? `${r.lsl}–${r.usl} °C` : "the safe range";
      a = {
        ...base,
        kind: "temp",
        severity: "critical",
        title: warm ? "Too warm" : "Too cold",
        sentence: endedAt
          ? `${place} was too ${warm ? "warm" : "cold"} for ${span} (${warm ? "up to" : "down to"} ${deg(r.worst_value)})${insideText}`
          : `${place} is too ${warm ? "warm" : "cold"} (${deg(r.last_value)}) for ${span}${insideText}`,
        detail: `Sensor ${r.device}. ${warm ? "Warmest" : "Coldest"} reading ${deg(r.worst_value)}, ${r.readings} ${r.readings === 1 ? "reading" : "readings"} outside the safe range (${range} when it started).`,
        steps: warm
          ? [`Move the food to a unit that is within ${range}`, "Check the door is closed and the cooling is running", "Ask QA whether the batches inside must be put on hold"]
          : ["Check the cooling setting: the food may freeze", "Ask QA whether the batches inside are still usable"],
      };
    }
    (endedAt ? ended : open).push(a);
  }
  return { open, ended };
}

// Polls the backend. { open, ended, refresh }; both empty when the backend can't be reached.
export function useLiveAlerts() {
  const [data, setData] = useState(null);
  const [now, setNow] = useState(() => Date.now() / 1000);
  const load = useCallback(async () => {
    try {
      const iso = (s) => encodeURIComponent(new Date(Date.now() - s * 1000).toISOString());
      const [rows, devices, readings, units, batches] = await Promise.all([
        api(`/api/alerts?since=${iso(LIVE.endedWindowS)}&limit=500`),
        api("/api/devices"),
        api(`/api/readings?since=${iso(LIVE.historyS)}&limit=5000`).catch(() => []),
        api("/api/containers").catch(() => []),
        api("/api/batches?include_inactive=true").catch(() => []), // names of closed batches too
      ]);
      setData({ rows, devices, readings, units, batches });
      setNow(Date.now() / 1000);
    } catch {
      setData(null);
    }
  }, []);
  useEffect(() => {
    load();
    const t = setInterval(load, LIVE.pollMs);
    return () => clearInterval(t);
  }, [load]);
  const result = useMemo(() => (data ? liveAlerts({ ...data, now }) : { open: [], ended: [] }), [data, now]);
  return { ...result, refresh: load };
}
