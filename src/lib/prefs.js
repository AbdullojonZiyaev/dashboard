// Per-browser preferences (theme, density, handled alerts, recent batches, tour).
// Wrapped in try/catch: storage can be unavailable (private windows) and the
// dashboard must work without it.

import { useEffect, useState } from "react";

const PREFIX = "cold-chain-dashboard:";

export function readPref(key, fallback) {
  try {
    const v = localStorage.getItem(PREFIX + key);
    return v === null ? fallback : JSON.parse(v);
  } catch {
    return fallback;
  }
}

const EVENT = "pref-change";

export function writePref(key, value) {
  try {
    localStorage.setItem(PREFIX + key, JSON.stringify(value));
  } catch {
    // not saved: lasts for this visit only
  }
  // Tell the other usePref(key) hooks on this page (other tabs get the "storage" event)
  if (typeof window !== "undefined") window.dispatchEvent(new CustomEvent(EVENT, { detail: { key, value } }));
}

export function usePref(key, fallback) {
  const [value, setValue] = useState(() => readPref(key, fallback));
  // Several components can use the same preference: keep them in step
  useEffect(() => {
    const onChange = (e) => e.detail.key === key && setValue(e.detail.value);
    const onStorage = (e) => e.key === PREFIX + key && setValue(readPref(key, fallback));
    window.addEventListener(EVENT, onChange);
    window.addEventListener("storage", onStorage);
    return () => {
      window.removeEventListener(EVENT, onChange);
      window.removeEventListener("storage", onStorage);
    };
  }, [key]); // eslint-disable-line react-hooks/exhaustive-deps
  // Written outside the state updater: writing notifies the other hooks, which must not
  // happen while React is rendering
  const set = (v) => {
    const next = typeof v === "function" ? v(readPref(key, value)) : v;
    setValue(next);
    writePref(key, next);
  };
  return [value, set];
}
