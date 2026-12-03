import { useEffect, useState } from "react";
import { fmtDateTime } from "../lib/format.js";
import { Segmented } from "./UI.jsx";
import { numberKeys } from "../lib/validate.js";

// Use-by: either pick a date (and an optional time, 23:59 if left empty),
// or say how many days from now (shelf life), e.g. 3 days.
// Value: "YYYY-MM-DDTHH:MM" in local time, "" for none, BAD while the input is incomplete.
export const EXPIRY_BAD = "invalid";
const BAD = EXPIRY_BAD;
const pad = (n) => String(n).padStart(2, "0");
const localDate = (d) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
const localTime = (d) => `${pad(d.getHours())}:${pad(d.getMinutes())}`;
const QUICK_DAYS = [1, 2, 3, 5, 7];

// now + n days, rounded up to the next quarter hour, as the input value
export function inDays(n, now = Date.now()) {
  const at = new Date(now + n * 86400e3);
  at.setMinutes(Math.ceil(at.getMinutes() / 15) * 15, 0, 0);
  return `${localDate(at)}T${localTime(at)}`;
}

function left(h) {
  if (h < 0) return "already expired";
  if (h < 1) return `in ${Math.round(h * 60)} min`;
  if (h < 48) return `in ${Math.round(h * 10) / 10} h`;
  return `in ${Math.round((h / 24) * 10) / 10} days`;
}

export default function ExpiryInput({ label, value, onChange }) {
  const [mode, setMode] = useState("days"); // "days" | "date"
  const [days, setDays] = useState("");
  const [date, setDate] = useState("");
  const [time, setTime] = useState("");
  // The form clears itself after an add: follow it
  useEffect(() => {
    if (!value) {
      setDays("");
      setDate("");
      setTime("");
    }
  }, [value]);

  const emitDate = (d, t, incomplete) => onChange(incomplete ? BAD : d ? `${d}T${t || "23:59"}` : "");
  const emitDays = (n) => {
    setDays(n);
    if (n === "") return onChange("");
    const x = Number(n);
    onChange(Number.isFinite(x) && x > 0 && x <= 3650 ? inDays(x) : BAD);
  };
  const switchTo = (m) => {
    setMode(m);
    // Carry the chosen moment over, so switching shows the same use-by
    if (m === "date" && value && value !== BAD) {
      setDate(value.slice(0, 10));
      setTime(value.slice(11, 16));
    }
    if (m === "days") emitDays(days);
  };
  const clear = () => {
    setDays("");
    setDate("");
    setTime("");
    onChange("");
  };

  const at = value && value !== BAD ? new Date(value) : null;
  const hoursLeft = at ? (at - Date.now()) / 3600e3 : null;
  return (
    <div className="field expiry" role="group" aria-label={label}>
      <span className="field-label">{label}</span>
      <Segmented
        label="How to set the use-by"
        options={[
          ["days", "Days from now"],
          ["date", "Pick a date"],
        ]}
        value={mode}
        onChange={switchTo}
      />
      {mode === "days" ? (
        <>
          <div className="expiry-row">
            <input type="number" inputMode="decimal" min="0" max="3650" step="any" value={days} onKeyDown={numberKeys} onChange={(e) => emitDays(e.target.value)} placeholder="3" aria-label="Days from now" aria-invalid={value === BAD} />
            <span className="muted">days</span>
          </div>
          <div className="expiry-quick">
            {QUICK_DAYS.map((n) => (
              <button key={n} type="button" className={`chip ${String(n) === days ? "chip-active" : ""}`} onClick={() => emitDays(String(n))}>
                +{n} {n === 1 ? "day" : "days"}
              </button>
            ))}
            {value && (
              <button type="button" className="btn btn-quiet btn-sm" onClick={clear}>
                No use-by
              </button>
            )}
          </div>
        </>
      ) : (
        <>
          <div className="expiry-row">
            <input
              type="date"
              aria-label="Use-by date"
              value={date}
              min={localDate(new Date())}
              onChange={(e) => {
                setDate(e.target.value);
                emitDate(e.target.value, time);
              }}
              // A partly typed date ("01/12/yyyy") has the value "" and fires no change: check on each key
              onKeyUp={(e) => e.target.validity.badInput && emitDate("", "", true)}
              onBlur={(e) => e.target.validity.badInput && emitDate("", "", true)}
            />
            <input
              type="time"
              aria-label="Use-by time (optional)"
              value={time}
              onChange={(e) => {
                setTime(e.target.value);
                const d = date || (e.target.value ? localDate(new Date()) : "");
                if (d !== date) setDate(d);
                emitDate(d, e.target.value);
              }}
            />
          </div>
          {value && (
            <div className="expiry-quick">
              <button type="button" className="btn btn-quiet btn-sm" onClick={clear}>
                No use-by
              </button>
            </div>
          )}
        </>
      )}
      <span className={`field-hint ${value === BAD || (hoursLeft !== null && hoursLeft < 0) ? "tone-bad" : ""}`}>
        {value === BAD
          ? mode === "days"
            ? "Days must be more than 0 (and at most 3650)."
            : "Finish the date (day, month and year)."
          : at
            ? `Use by ${fmtDateTime(at / 1000)} · ${left(hoursLeft)}${mode === "date" && !time ? " (time not set: 23:59)" : ""}`
            : "Optional"}
      </span>
    </div>
  );
}
