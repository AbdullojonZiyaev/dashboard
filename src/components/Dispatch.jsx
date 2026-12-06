// Dispatch a meal batch to its flight: sets the flight (if it has none) and closes the batch
// (POST /api/batches/{code}/dispatch). Used on the scanner (Dispatch mode) and under Manage → Batches.
import { useState } from "react";
import { Plane } from "lucide-react";
import { cleanFlight, flightError } from "../lib/validate.js";
import { fmtQty, tsOf } from "../lib/tracking.js";
import { fmtDateTime } from "../lib/format.js";
import { DietNotices } from "./Diet.jsx";

// Why a batch can't be dispatched (the same checks as the backend), or null
export function dispatchBlock(b, now = Date.now() / 1000) {
  if (!b) return null;
  if (b.stage !== "meal") return `${b.code} is not a meal batch: only meal batches go on a flight`;
  if (b.dispatched_at) return `${b.code} was dispatched on ${b.flight} already`;
  if (!b.active) return `${b.code} is closed`;
  if (tsOf(b.expires_at) && tsOf(b.expires_at) < now) return `${b.code} is past its use-by and can't go on a flight`;
  if (b.problems?.length) return `${b.code} can't go on a flight until its problem is fixed`;
  return null;
}

export const dispatchedText = (b) => (b.dispatched_at ? `Dispatched on ${b.flight} · ${fmtDateTime(tsOf(b.dispatched_at))}${b.dispatched_by ? ` by ${b.dispatched_by}` : ""}` : null);

// b: the meal batch. send(flight) -> truthy when it worked
export default function DispatchForm({ b, send, busy = false }) {
  const [typed, setTyped] = useState("");
  const flight = b.flight ?? cleanFlight(typed);
  const err = b.flight ? null : typed ? flightError(typed) : "Type the flight";
  const block = dispatchBlock(b);
  return (
    <div className="dispatch">
      <p>
        <strong>
          {b.code} · {b.name}
        </strong>
        <span className="muted small">
          {fmtQty(b) ? ` · ${fmtQty(b)}` : ""}
          {b.meal_code ? ` · ${b.meal_code}` : ""}
        </span>
      </p>
      <DietNotices b={b} />
      {block && !b.problems?.length && <p className="notice notice-critical">{block}.</p>}
      {!block && (
        <form
          className="dispatch-form"
          onSubmit={(e) => {
            e.preventDefault();
            if (!err) send(b.flight ? null : flight);
          }}
        >
          {b.flight ? (
            <p>
              For flight <strong>{b.flight}</strong>
              <span className="muted small"> (set when it was registered)</span>
            </p>
          ) : (
            <label className="field">
              <span className="field-label">Flight</span>
              <input value={typed} onChange={(e) => setTyped(e.target.value.toUpperCase())} placeholder="EK202" autoCapitalize="characters" autoCorrect="off" maxLength={20} aria-invalid={Boolean(typed && err)} />
              {typed && err && <span className="field-hint tone-bad">{err}</span>}
            </label>
          )}
          <button className="btn btn-primary btn-big" disabled={busy || Boolean(err)}>
            <Plane size={18} aria-hidden="true" /> {busy ? "Saving…" : `Dispatch ${b.code}${flight && !err ? ` on ${flight}` : ""}`}
          </button>
          <span className="field-hint">The batch is closed: it can still be traced, but not scanned or used again (an admin can reopen it).</span>
        </form>
      )}
    </div>
  );
}
