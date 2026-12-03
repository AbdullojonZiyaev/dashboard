// Form checks, the same rules as the backend (backend/api/tracking.py), so mistakes show at the field
// before anything is sent. Each returns a message for the person, or null when the value is fine.

export const MAX_QTY = 1e6;
export const WHOLE_UNITS = new Set(["pcs", "portions", "meals"]);
const FLIGHT_RE = /^[A-Z0-9]{2}[0-9]{1,4}[A-Z]?$/;
const CODE_RE = /^[A-Z0-9][A-Z0-9_-]{0,39}$/;
const DEVICE_RE = /^[A-Za-z0-9_-]{1,100}$/;
const USERNAME_RE = /^[a-z0-9._-]{2,40}$/;
const fmt = (x) => String(Math.round(x * 1000) / 1000);

// Number inputs accept "-", "+" and "e" (1e5) as you type: refuse those keys so a minus can't be typed
export function numberKeys(e) {
  if (["-", "+", "e", "E"].includes(e.key)) e.preventDefault();
}

// A quantity (or amount) typed in a number box. "" = not given. bad: the box holds text that isn't a number.
export function qtyError(value, unit, { bad = false, label = "Quantity" } = {}) {
  if (bad) return `${label}: type a number`;
  if (value === "" || value == null) return null;
  const x = Number(value);
  if (!Number.isFinite(x)) return `${label}: type a number`;
  if (x <= 0) return `${label} must be more than 0`;
  if (x > MAX_QTY) return `${label} is too large (at most 1,000,000)`;
  if (WHOLE_UNITS.has(unit) && !Number.isInteger(x)) return `${label} in ${unit} must be a whole number`;
  return null;
}

// What is left of a batch to use as an input: its quantity minus the amounts already linked (null: unknown)
export function leftOf(b) {
  if (b?.quantity == null) return null;
  return Math.max(0, b.quantity - (b.used_amount ?? 0));
}

// The amount of `input` used in a new batch
export function amountError(value, input, opts = {}) {
  const e = qtyError(value, input?.quantity_unit, { label: "Amount", ...opts });
  if (e || value === "" || value == null) return e;
  const left = leftOf(input);
  if (left !== null && Number(value) > left + 1e-9)
    return `Only ${fmt(left)} ${input.quantity_unit ?? ""} of ${input.code} is left`.replace(/\s+of/, " of");
  return null;
}

export const cleanFlight = (s) => String(s ?? "").replace(/\s+/g, "").toUpperCase();
export function flightError(value) {
  const f = cleanFlight(value);
  if (!f) return null;
  return FLIGHT_RE.test(f) ? null : "Flight should look like EK202: the airline code, then the number";
}

export function codeError(value, taken = false) {
  const c = String(value ?? "").trim().toUpperCase();
  if (!c) return "Give the code on the label";
  if (c.length > 40) return "At most 40 characters";
  if (!CODE_RE.test(c)) return "Letters, numbers, - and _ only (start with a letter or number)";
  if (taken) return `${c} is used already`;
  return null;
}

export function textError(value, { max, required = false, label = "This" } = {}) {
  const t = String(value ?? "").trim();
  if (!t) return required ? `${label} can't be empty` : null;
  if (max && t.length > max) return `${label} is too long (at most ${max} characters)`;
  return null;
}

// value: the use-by as "YYYY-MM-DDTHH:MM" (local) or ""
export function useByError(value, now = Date.now()) {
  if (!value) return null;
  const at = new Date(value).getTime();
  if (!Number.isFinite(at)) return "Finish the use-by date";
  if (at < now - 5 * 60e3) return "The use-by is in the past: food past its use-by can't be registered";
  if (at > now + 3650 * 86400e3) return "The use-by is more than 10 years away: check the date";
  return null;
}

export const deviceError = (v) => (!String(v ?? "").trim() || DEVICE_RE.test(String(v).trim()) ? null : "Letters, numbers, - and _ only");
export const usernameError = (v) => (USERNAME_RE.test(String(v ?? "").trim().toLowerCase()) ? null : "2–40 of a–z, 0–9, . _ -");
export const passwordError = (v) => (String(v ?? "").length >= 8 ? null : "At least 8 characters");
