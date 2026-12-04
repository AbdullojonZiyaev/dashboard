// Batch tracking from the backend (system/backend, tracking.py): the three stages of the process
// flow, what each batch was made from, and which truck, trolley, fridge or cold room it is in.
// Data loggers change it from the scan page (#/scan) on their phone; the dashboard only reads it,
// without signing in.

import { useCallback, useEffect, useState } from "react";
import { BACKEND } from "./backend.js";
import { readPref, writePref } from "./prefs.js";

export const UNIT_KINDS = [
  ["truck", "Truck"],
  ["trolley", "Trolley"],
  ["fridge", "Fridge"],
  ["cold_room", "Cold room"],
  ["other", "Other"],
];
export const kindLabel = (k) => UNIT_KINDS.find(([v]) => v === k)?.[1] ?? k;

// ---- the three stages ----
//   ingredient lot    received from a supplier                  e.g. 20 kg chicken breast
//   production batch  a dish cooked from ingredient lots          e.g. 15 kg grilled chicken
//   meal batch        assembled from production batches, for a flight
export const STAGES = [
  { key: "ingredient", label: "Ingredient lot", plural: "Ingredient lots", short: "Lot", prefix: "L", units: ["kg", "L", "pcs"], example: "Chicken breast" },
  { key: "production", label: "Production batch", plural: "Production batches", short: "Production", prefix: "P", units: ["kg", "L", "portions"], example: "Grilled chicken" },
  { key: "meal", label: "Meal batch", plural: "Meal batches", short: "Meal", prefix: "M", units: ["meals"], example: "Chicken & rice meal" },
];
export const stageOf = (key) => STAGES.find((s) => s.key === key) ?? STAGES[2];
// What each stage is made from
export const INPUT_STAGE = { production: "ingredient", meal: "production" };

// "20 kg", "120 meals", "" when no quantity
export function fmtQty(b) {
  if (b?.quantity === null || b?.quantity === undefined) return "";
  const q = Number.isInteger(b.quantity) ? b.quantity : Math.round(b.quantity * 100) / 100;
  return `${q}${b.quantity_unit ? ` ${b.quantity_unit}` : ""}`;
}

// Next free code for a stage: L-1, L-2 ... (one more than the highest number used)
export function nextCode(stage, batches) {
  const prefix = stageOf(stage).prefix;
  const re = new RegExp(`^${prefix}-(\\d+)$`);
  const max = batches.reduce((m, b) => Math.max(m, Number(b.code.match(re)?.[1] ?? 0)), 0);
  return `${prefix}-${max + 1}`;
}

// A production or meal batch with nothing linked: its history is incomplete
export const missingInputs = (b) => Boolean(INPUT_STAGE[b.stage]) && !(b.inputs?.length > 0);

// What a batch was made from, all the way back: { batch, amount, children: [...] }
// (stages only go forward, so there are no loops; `seen` guards against bad data anyway)
export function traceBack(code, byCode, amount = null, seen = new Set()) {
  const batch = byCode.get(code);
  if (!batch || seen.has(code)) return { code, batch: batch ?? null, amount, children: [] };
  const next = new Set(seen).add(code);
  return { code, batch, amount, children: (batch.inputs ?? []).map((i) => traceBack(i.code, byCode, i.amount, next)) };
}

// What a batch went into, all the way forward
export function traceForward(code, byCode, seen = new Set()) {
  const batch = byCode.get(code);
  if (!batch || seen.has(code)) return { code, batch: batch ?? null, children: [] };
  const next = new Set(seen).add(code);
  return { code, batch, children: (batch.used_in ?? []).map((c) => traceForward(c, byCode, next)) };
}

// Every batch in a trace tree (not the root)
export function treeBatches(node) {
  return node.children.flatMap((c) => [c, ...treeBatches(c)]);
}

// Meal batches grouped by flight, flights in code order; meal batches with no flight last
export function byFlight(batches) {
  const groups = new Map();
  for (const b of batches) {
    if (b.stage !== "meal") continue;
    const k = b.flight ?? "";
    if (!groups.has(k)) groups.set(k, []);
    groups.get(k).push(b);
  }
  return [...groups.entries()]
    .sort(([a], [b]) => (a === "") - (b === "") || a.localeCompare(b))
    .map(([flight, list]) => ({ flight: flight || null, batches: list, meals: list.reduce((n, b) => n + (b.quantity_unit === "meals" || !b.quantity_unit ? (b.quantity ?? 0) : 0), 0) }));
}

const CODE_RE = /^[A-Z0-9][A-Z0-9_-]{0,39}$/;
export const cleanCode = (s) => String(s ?? "").trim().toUpperCase();
export const isCode = (s) => CODE_RE.test(cleanCode(s));

// ---- what goes in a QR code ----
// A link to the scan page, so a phone's own camera app also opens the right page:
//   https://<server>/#/scan?batch=B-1042     https://<server>/#/scan?unit=T-07
// The scan page also accepts "BATCH:B-1042" / "UNIT:T-07" and plain codes it can look up.
export function qrText(type, code, base = typeof location === "undefined" ? "" : `${location.origin}${location.pathname}`) {
  return `${base}#/scan?${type === "batch" ? "batch" : "unit"}=${encodeURIComponent(code)}`;
}

// -> { type: "batch" | "unit" | null, code }   (type null: a plain code, look it up)
export function parseScan(text) {
  const s = String(text ?? "").trim();
  if (!s) return null;
  const hash = s.indexOf("#/scan?");
  if (hash >= 0) {
    const q = new URLSearchParams(s.slice(hash + 7));
    if (q.get("batch")) return { type: "batch", code: cleanCode(q.get("batch")) };
    if (q.get("unit")) return { type: "unit", code: cleanCode(q.get("unit")) };
    return null;
  }
  const m = s.match(/^(BATCH|UNIT)\s*[:/]\s*(.+)$/i);
  if (m) return { type: m[1].toLowerCase(), code: cleanCode(m[2]) };
  return isCode(s) ? { type: null, code: cleanCode(s) } : null;
}

// Decide what a scanned code is, using the registered lists
export function classify(scan, batches, units) {
  if (!scan) return { error: "Not a batch or unit QR code" };
  const batch = batches.find((b) => b.code === scan.code);
  const unit = units.find((u) => u.code === scan.code);
  if (scan.type === "batch" || (!scan.type && batch && !unit)) return batch ? { type: "batch", item: batch } : { error: `Batch ${scan.code} is not registered` };
  if (scan.type === "unit" || (!scan.type && unit && !batch)) return unit ? { type: "unit", item: unit } : { error: `Unit ${scan.code} is not registered` };
  if (batch && unit) return { error: `${scan.code} is both a batch and a unit code. Scan the QR label instead.` };
  return { error: `${scan.code} is not registered` };
}

// ---- requests ----

const SESSION_KEY = "trackSession";
export const loadSession = () => readPref(SESSION_KEY, null);
export const saveSession = (s) => writePref(SESSION_KEY, s);

export class ApiError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

export async function api(path, { method = "GET", body, token, signal } = {}) {
  const headers = { Accept: "application/json" };
  if (body !== undefined) headers["Content-Type"] = "application/json";
  if (token) headers.Authorization = `Bearer ${token}`;
  let res;
  try {
    res = await fetch(`${BACKEND}${path}`, { method, headers, body: body === undefined ? undefined : JSON.stringify(body), signal });
  } catch (e) {
    if (e.name === "AbortError") throw e;
    throw new ApiError(0, "Can't reach the server. Check the connection and try again.");
  }
  if (res.status === 204) return null;
  const data = await res.json().catch(() => null);
  if (!res.ok) {
    const msg = typeof data?.detail === "string" ? data.detail : data?.fields?.length ? `Check: ${data.fields.join(", ")}` : `${res.status} ${res.statusText || "error"}`;
    throw new ApiError(res.status, msg);
  }
  return data;
}

// Signed-in user for the scan and manage pages, kept in this browser until it expires (12 h)
export function useSession() {
  const [session, setSession] = useState(() => {
    const s = loadSession();
    return s && Date.parse(s.expires_at) > Date.now() ? s : null;
  });
  const set = useCallback((s) => {
    saveSession(s);
    setSession(s);
  }, []);
  // Check the token is still good (an admin may have disabled the account)
  useEffect(() => {
    if (!session) return;
    api("/api/auth/me", { token: session.token }).then(
      (user) => set({ ...session, user }),
      (e) => e.status === 401 && set(null),
    );
  }, [session?.token]); // eslint-disable-line react-hooks/exhaustive-deps
  const login = async (username, password) => set(await api("/api/auth/login", { method: "POST", body: { username, password } }));
  const logout = async () => {
    const t = session?.token;
    set(null);
    if (t) await api("/api/auth/logout", { method: "POST", token: t }).catch(() => {});
  };
  // Wrapper that signs out on 401, so an expired session shows the sign-in form again
  const call = useCallback(
    async (path, opts = {}) => {
      try {
        return await api(path, { ...opts, token: session?.token });
      } catch (e) {
        if (e.status === 401) set(null);
        throw e;
      }
    },
    [session?.token, set],
  );
  return { session, user: session?.user ?? null, login, logout, call };
}

// Units, batches (with where each is now) and the latest scans, refreshed every `pollMs`.
// batches: the open ones; allBatches: closed ones too (codes in use, traces).
// status: "checking" | "live" | "offline"
export function useTracking(enabled = true, pollMs = 5000) {
  const [state, setState] = useState({ status: "checking", units: [], batches: [], allBatches: [], moves: [], devices: [], error: null, at: null });
  const [tick, setTick] = useState(0);
  const refresh = useCallback(() => setTick((t) => t + 1), []);
  useEffect(() => {
    if (!enabled) return;
    let stop = false;
    let ctl;
    const load = async () => {
      ctl = new AbortController();
      const timeout = setTimeout(() => ctl.abort(), 6000);
      try {
        const [units, allBatches, moves, devices] = await Promise.all([
          api("/api/containers", { signal: ctl.signal }),
          api("/api/batches?include_inactive=true", { signal: ctl.signal }),
          api("/api/assignments?limit=30", { signal: ctl.signal }),
          api("/api/devices", { signal: ctl.signal }).catch(() => []),
        ]);
        if (!stop) setState({ status: "live", units, batches: allBatches.filter((b) => b.active), allBatches, moves, devices, error: null, at: Date.now() });
      } catch (e) {
        if (!stop) setState((s) => ({ ...s, status: "offline", error: e.name === "AbortError" ? "no answer within 6 s" : e.message, at: Date.now() }));
      } finally {
        clearTimeout(timeout);
      }
    };
    load();
    const t = setInterval(load, pollMs);
    return () => {
      stop = true;
      clearInterval(t);
      ctl?.abort();
    };
  }, [enabled, pollMs, tick]);
  return { ...state, refresh };
}

// Group batches by the unit they are in. -> { units: [{...unit, batches, meals, sensor}], loose: [batches in no unit] }
// meals: the number of meals in the meal batches inside
export function contents({ units, batches, devices = [] }) {
  const byCode = new Map(units.map((u) => [u.code, { ...u, batches: [], meals: 0, sensor: devices.find((d) => d.device === u.device) ?? null }]));
  const loose = [];
  for (const b of batches) {
    const u = b.container && byCode.get(b.container);
    if (u) {
      u.batches.push(b);
      if (b.stage === "meal" || !b.stage) u.meals += b.quantity ?? 0;
    } else loose.push(b);
  }
  const order = Object.fromEntries(UNIT_KINDS.map(([k], i) => [k, i]));
  const list = [...byCode.values()].sort((a, b) => order[a.kind] - order[b.kind] || a.name.localeCompare(b.name));
  for (const u of list) u.batches.sort((a, b) => Date.parse(b.assigned_at) - Date.parse(a.assigned_at));
  return { units: list, loose };
}

export const tsOf = (iso) => (iso ? Date.parse(iso) / 1000 : null);
// When a reading was taken: the node's time for buffered readings (measured_at), else when it arrived
export const readingTs = (r) => tsOf(r.measured_at ?? r.received_at);

// ---- one batch's whole history ----

// Scans of one batch (any order) -> its stays, oldest first:
// [{ id, unit (code or null = in no unit), previous, from, to (null = still there), by }]
export function batchStays(moves) {
  const asc = moves.slice().sort((a, b) => Date.parse(a.assigned_at) - Date.parse(b.assigned_at) || a.id - b.id);
  return asc.map((m, i) => ({
    id: m.id,
    unit: m.container,
    previous: m.previous ?? (i > 0 ? asc[i - 1].container : null),
    from: tsOf(m.assigned_at),
    to: i + 1 < asc.length ? tsOf(asc[i + 1].assigned_at) : null,
    by: m.assigned_by,
  }));
}

// Temperature while the batch was in a unit: readings [{measured_at, temperature}] between from and to
export function stayTemps(readings, from, to, spec) {
  const vals = readings.filter((r) => {
    const t = readingTs(r);
    return t >= from && (to === null || t <= to) && Number.isFinite(r.temperature);
  });
  if (!vals.length) return { n: 0 };
  const temps = vals.map((r) => r.temperature);
  const outside = spec ? temps.filter((t) => t > spec.usl || t < spec.lsl).length : 0;
  return { n: temps.length, min: Math.min(...temps), max: Math.max(...temps), avg: temps.reduce((a, b) => a + b, 0) / temps.length, outside };
}

const csvCell = (v) => {
  const s = v === null || v === undefined ? "" : String(v);
  // Quote, and stop spreadsheet apps reading a value as a formula
  return /^[=+\-@]/.test(s) || /[",\n]/.test(s) ? `"${(/^[=+\-@]/.test(s) ? "'" : "") + s.replace(/"/g, '""')}"` : s;
};

export function historyCsv(batch, stays, unitName, temps = {}) {
  const iso = (ts) => (ts ? new Date(ts * 1000).toISOString() : "");
  const rows = [["batch", "name", "from", "to", "unit_code", "unit", "minutes", "scanned_by", "readings", "min_c", "avg_c", "max_c", "readings_outside_limits"]];
  for (const s of stays) {
    const t = temps[s.id] ?? {};
    const end = s.to ?? Date.now() / 1000;
    rows.push([batch.code, batch.name, iso(s.from), iso(s.to), s.unit ?? "", s.unit ? unitName(s.unit) : "not in a unit", Math.round((end - s.from) / 60), s.by, t.n ?? "", t.n ? t.min.toFixed(1) : "", t.n ? t.avg.toFixed(1) : "", t.n ? t.max.toFixed(1) : "", t.n ? t.outside : ""]);
  }
  return rows.map((r) => r.map(csvCell).join(",")).join("\n");
}
