// Reads what the backend API (system/backend) has stored.
// In development Vite forwards /backend/* to the API (see vite.config.js), so no CORS
// setup is needed. Set VITE_BACKEND_URL to call the API somewhere else.

import { useEffect, useState } from "react";
import { readPref, writePref } from "./prefs.js";

export const BACKEND = import.meta.env.VITE_BACKEND_URL || "/backend";
const POLL_MS = 10_000;

async function getJson(path, signal) {
  const res = await fetch(`${BACKEND}${path}`, { signal, headers: { Accept: "application/json" } });
  if (!res.ok) throw new Error(`${res.status} ${res.statusText || "error"}`);
  const data = await res.json();
  if (!Array.isArray(data)) throw new Error("unexpected answer");
  return data;
}

// Latest readings and devices, refreshed every 10 s while `enabled`.
// status: "checking" | "live" | "offline"
export function useBackendReadings(enabled, limit = 300) {
  const [state, setState] = useState({ status: "checking", readings: [], devices: [], error: null, checkedAt: null });
  useEffect(() => {
    if (!enabled) return;
    let stop = false;
    let ctl;
    const load = async () => {
      ctl = new AbortController();
      const timeout = setTimeout(() => ctl.abort(), 5000);
      try {
        const [readings, devices] = await Promise.all([getJson(`/api/readings?limit=${limit}`, ctl.signal), getJson("/api/devices", ctl.signal)]);
        if (!stop) setState({ status: "live", readings, devices, error: null, checkedAt: Date.now() });
      } catch (e) {
        if (!stop) setState((s) => ({ ...s, status: "offline", error: e.name === "AbortError" ? "no answer within 5 s" : e.message, checkedAt: Date.now() }));
      } finally {
        clearTimeout(timeout);
      }
    };
    load();
    const t = setInterval(load, POLL_MS);
    return () => {
      stop = true;
      clearInterval(t);
      ctl?.abort();
    };
  }, [enabled, limit]);
  return state;
}

// Readings of every device over the last `windowS` seconds (Infinity = all time, newest 5000), grouped per device and
// shaped like the dashboard's own devices ({ id, history: [{ ts, "t:<sensor>": temp }] }),
// so the control chart can use them. The current format has one sensor per device ("main").
// status: "checking" | "live" | "offline"
export const BACKEND_SENSOR = "main";
const HISTORY_LIMIT = 5000;
export function useBackendHistory(enabled, windowS) {
  const [state, setState] = useState({ status: "checking", devices: [], truncated: false, error: null });
  useEffect(() => {
    if (!enabled) return;
    let stop = false;
    let ctl;
    const load = async () => {
      ctl = new AbortController();
      const timeout = setTimeout(() => ctl.abort(), 8000);
      try {
        const since = Number.isFinite(windowS) ? `&since=${encodeURIComponent(new Date(Date.now() - windowS * 1000).toISOString())}` : "";
        const rows = await getJson(`/api/readings?limit=${HISTORY_LIMIT}${since}`, ctl.signal);
        const byDevice = new Map();
        for (const r of rows) {
          const ts = Date.parse(r.measured_at ?? r.received_at) / 1000;
          if (!Number.isFinite(ts) || !Number.isFinite(r.temperature)) continue;
          if (!byDevice.has(r.device)) byDevice.set(r.device, []);
          byDevice.get(r.device).push({ ts, [`t:${BACKEND_SENSOR}`]: r.temperature, [`rh:${BACKEND_SENSOR}`]: r.humidity });
        }
        const devices = [...byDevice.entries()].sort(([a], [b]) => a.localeCompare(b)).map(([id, history]) => ({ id, history: history.sort((a, b) => a.ts - b.ts) }));
        const last = rows[rows.length - 1];
        const oldest = last ? Date.parse(last.measured_at ?? last.received_at) / 1000 : null;
        if (!stop) setState({ status: "live", devices, truncated: rows.length >= HISTORY_LIMIT, oldest, error: null });
      } catch (e) {
        if (!stop) setState((s) => ({ ...s, status: "offline", error: e.name === "AbortError" ? "no answer within 8 s" : e.message }));
      } finally {
        clearTimeout(timeout);
      }
    };
    load();
    const t = setInterval(load, POLL_MS);
    return () => {
      stop = true;
      clearInterval(t);
      ctl?.abort();
    };
  }, [enabled, windowS]);
  return state;
}

// USL / LSL for the live backend sensors: one safe range shared by everyone, stored in the backend
// (GET/PATCH /api/settings/safe-range). Alerts are raised against it by the backend. Until it has
// loaded (or when the backend can't be reached) the last range seen in this browser is used.
// The default is a room-temperature range because the current test sensor is not in a fridge.
export const LIVE_SPEC_DEFAULT = { lsl: 20, usl: 25 };
const SPEC_POLL_MS = 60_000;
let specCache = readPref("liveSpec", LIVE_SPEC_DEFAULT);
const specListeners = new Set();
let specTimer = null;

function setSpec(next) {
  specCache = next;
  writePref("liveSpec", { lsl: next.lsl, usl: next.usl });
  for (const fn of specListeners) fn(next);
}
async function loadSpec() {
  try {
    const res = await fetch(`${BACKEND}/api/settings/safe-range`, { headers: { Accept: "application/json" } });
    if (!res.ok) return;
    const s = await res.json();
    if (Number.isFinite(s?.lsl) && Number.isFinite(s?.usl) && (s.lsl !== specCache.lsl || s.usl !== specCache.usl || s.updated_at !== specCache.updated_at)) setSpec(s);
  } catch {
    // offline: keep the last range
  }
}
// Saves the shared range (admins only). Throws with the backend's message.
export async function saveLiveSpec({ lsl, usl }, token) {
  const res = await fetch(`${BACKEND}/api/settings/safe-range`, {
    method: "PATCH",
    headers: { Accept: "application/json", "Content-Type": "application/json", ...(token ? { Authorization: `Bearer ${token}` } : {}) },
    body: JSON.stringify({ lsl, usl }),
  }).catch(() => {
    throw new Error("Can't reach the server. Check the connection and try again.");
  });
  const data = await res.json().catch(() => null);
  if (!res.ok) throw new Error(typeof data?.detail === "string" ? data.detail : `${res.status} error`);
  setSpec(data);
  return data;
}
export const refreshLiveSpec = loadSpec;

// [spec, refresh]: spec is { lsl, usl, updated_at?, updated_by? }
export function useLiveSpec() {
  const [spec, set] = useState(specCache);
  useEffect(() => {
    specListeners.add(set);
    set(specCache);
    if (specListeners.size === 1) {
      loadSpec();
      specTimer = setInterval(loadSpec, SPEC_POLL_MS);
    }
    return () => {
      specListeners.delete(set);
      if (!specListeners.size) clearInterval(specTimer);
    };
  }, []);
  return [spec, loadSpec];
}

// The status a node reports for a sensor: NORMAL, or a fault such as SENSOR_ERROR (then no values)
export const isFault = (status) => Boolean(status) && status !== "NORMAL";
export function statusLabel(status) {
  if (!status || status === "NORMAL") return "Normal";
  const words = status.replace(/_/g, " ").toLowerCase();
  return words.charAt(0).toUpperCase() + words.slice(1);
}
