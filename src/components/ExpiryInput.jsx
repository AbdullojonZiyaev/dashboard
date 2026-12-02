import { useEffect, useState } from "react";
import { fmtDateTime } from "../lib/format.js";

// Expiry: quick "+4 h" style buttons, or a date and an optional time (23:59 if left empty).
// Value: "YYYY-MM-DDTHH:MM" in local time, "" for none, BAD while the date is incomplete.
export const EXPIRY_BAD = "invalid";
const BAD = EXPIRY_BAD;
const pad = (n) => String(n).padStart(2, "0");
const localDate = (d) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
const localTime = (d) => `${pad(d.getHours())}:${pad(d.getMinutes())}`;
const QUICK = [4, 6, 12, 24];

export default function ExpiryInput({ label, value, onChange }) {
  const [date, setDate] = useState("");
  const [time, setTime] = useState("");
  // The form clears itself after an add: follow it
  useEffect(() => {
    if (!value) {
      setDate("");
      setTime("");
    }
  }, [value]);
  const emit = (d, t, incomplete) => onChange(incomplete ? BAD : d ? `${d}T${t || "23:59"}` : "");
  const quick = (h) => {
    // now + h, rounded up to the next quarter hour
    const at = new Date(Date.now() + h * 3600e3);
    at.setMinutes(Math.ceil(at.getMinutes() / 15) * 15, 0, 0);
    const d = localDate(at);
    const t = localTime(at);
    setDate(d);
    setTime(t);
    emit(d, t);
  };
  const at = value && value !== BAD ? new Date(value) : null;
  const hoursLeft = at ? (at - Date.now()) / 3600e3 : null;
  return (
    <div className="field expiry" role="group" aria-label={label}>
      <span className="field-label">{label}</span>
      <div className="expiry-row">
        <input
          type="date"
          aria-label="Expiry date"
          value={date}
          onChange={(e) => {
            setDate(e.target.value);
            emit(e.target.value, time);
          }}
          // A partly typed date ("01/12/yyyy") has the value "" and fires no change: check on each key
          onKeyUp={(e) => e.target.validity.badInput && emit("", "", true)}
          onBlur={(e) => e.target.validity.badInput && emit("", "", true)}
        />
        <input
          type="time"
          aria-label="Expiry time"
          value={time}
          onChange={(e) => {
            setTime(e.target.value);
            const d = date || (e.target.value ? localDate(new Date()) : "");
            if (d !== date) setDate(d);
            emit(d, e.target.value);
          }}
        />
      </div>
      <div className="expiry-quick">
        {QUICK.map((h) => (
          <button key={h} type="button" className="chip" onClick={() => quick(h)}>
            +{h} h
          </button>
        ))}
        {(date || time) && (
          <button
            type="button"
            className="btn btn-quiet btn-sm"
            onClick={() => {
              setDate("");
              setTime("");
              emit("", "");
            }}
          >
            No expiry
          </button>
        )}
      </div>
      <span className={`field-hint ${value === BAD || (hoursLeft !== null && hoursLeft < 0) ? "tone-bad" : ""}`}>
        {value === BAD
          ? "Finish the date (day, month and year)."
          : at
            ? `${fmtDateTime(at / 1000)} · ${hoursLeft < 0 ? "already expired" : `in ${hoursLeft < 1 ? `${Math.round(hoursLeft * 60)} min` : `${Math.round(hoursLeft * 10) / 10} h`}`}${time ? "" : " (time not set: 23:59)"}`
            : "Optional"}
      </span>
    </div>
  );
}
