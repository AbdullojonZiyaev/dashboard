import { useEffect, useMemo, useRef, useState } from "react";
import { ArrowRight, CheckCircle2, LogOut, PackageMinus, X } from "lucide-react";
import QrScanner from "../components/QrScanner.jsx";
import SignIn from "../components/SignIn.jsx";
import { classify, kindLabel, parseScan, tsOf, useSession, useTracking } from "../lib/tracking.js";
import { fmtTime } from "../lib/format.js";

// Phone page for data loggers (#/scan). Scan a batch label and a unit label (either order),
// check, confirm. Scanning a batch that is already in a unit moves it (reassignment).
// QR labels are links to this page, so the phone's own camera app opens it with the code filled in.
export default function Scan({ route }) {
  const auth = useSession();
  useEffect(() => {
    document.title = "Batch scanner";
  }, []);

  return (
    <div className="scan-page">
      <header className="scan-head">
        <strong>Batch scanner</strong>
        {auth.user && (
          <span className="scan-user">
            <span className="muted">{auth.user.name}</span>
            <button className="btn btn-quiet btn-sm" onClick={auth.logout}>
              <LogOut size={16} /> Sign out
            </button>
          </span>
        )}
      </header>
      {auth.user ? <Scanner auth={auth} route={route} /> : <SignIn login={auth.login} title="Sign in to scan" note="Data loggers record which batch goes into which truck, trolley or fridge." />}
    </div>
  );
}

function Scanner({ auth, route }) {
  const data = useTracking(true, 10000);
  const [batch, setBatch] = useState(null);
  const [unit, setUnit] = useState(null);
  const [keepUnit, setKeepUnit] = useState(true);
  const [flash, setFlash] = useState(null); // { tone, text }
  const [busy, setBusy] = useState(false);
  const [typed, setTyped] = useState("");
  const [done, setDone] = useState([]);
  const fromLink = useRef(route.params);

  const unitByCode = useMemo(() => Object.fromEntries(data.units.map((u) => [u.code, u])), [data.units]);
  const unitName = (code) => (code ? (unitByCode[code]?.name ?? code) : "no unit");
  // Keep the chosen batch up to date (another logger may have moved it)
  const current = batch ? (data.batches.find((b) => b.code === batch.code) ?? batch) : null;

  const take = (text) => {
    const r = classify(parseScan(text), data.batches, data.units);
    if (r.error) return setFlash({ tone: "critical", text: r.error });
    setFlash(null);
    if (r.type === "batch") setBatch(r.item);
    else setUnit(r.item);
  };

  // Opened from a QR link (phone camera app): fill in that code once the lists are loaded
  useEffect(() => {
    if (data.status !== "live" || !fromLink.current) return;
    const p = fromLink.current;
    fromLink.current = null;
    if (p.batch) take(`BATCH:${p.batch}`);
    if (p.unit) take(`UNIT:${p.unit}`);
  }, [data.status]); // eslint-disable-line react-hooks/exhaustive-deps

  const send = async (container) => {
    setBusy(true);
    try {
      const r = await auth.call("/api/assignments", { method: "POST", body: { batch: current.code, container } });
      const text = container ? (r.previous ? `Moved ${r.batch} from ${unitName(r.previous)} to ${unitName(container)}` : `Put ${r.batch} in ${unitName(container)}`) : `Took ${r.batch} out of ${unitName(r.previous)}`;
      setFlash({ tone: "ok", text });
      setDone((d) => [{ id: r.id, text, at: tsOf(r.assigned_at) }, ...d].slice(0, 10));
      setBatch(null);
      if (!keepUnit || !container) setUnit(null);
      data.refresh();
    } catch (e) {
      setFlash({ tone: "critical", text: e.message });
    } finally {
      setBusy(false);
    }
  };

  const same = current && unit && current.container === unit.code;
  const moving = current?.container && unit && !same;

  return (
    <div className="scan-body">
      {data.status === "offline" && (
        <p className="notice notice-critical" role="alert">
          Can't reach the server ({data.error}). Scans can't be saved until it's back.
        </p>
      )}

      <QrScanner onScan={take} paused={busy} />

      <form
        className="scan-type"
        onSubmit={(e) => {
          e.preventDefault();
          if (typed.trim()) take(typed);
          setTyped("");
        }}
      >
        <input value={typed} onChange={(e) => setTyped(e.target.value)} placeholder="Or type a code, e.g. B-1042" aria-label="Type a batch or unit code" autoCapitalize="characters" autoCorrect="off" />
        <button className="btn btn-secondary">Add</button>
      </form>

      {flash && (
        <p className={`notice notice-${flash.tone} scan-flash`} role={flash.tone === "critical" ? "alert" : "status"}>
          {flash.tone === "ok" && <CheckCircle2 size={18} aria-hidden="true" />}
          <span>{flash.text}</span>
        </p>
      )}

      <div className="scan-slots">
        <Slot n="1" label="Batch" empty="Scan a batch label" onClear={current && (() => setBatch(null))}>
          {current && (
            <>
              <strong>
                {current.code} · {current.meal}
              </strong>
              <span className="muted small">
                {current.quantity ? `${current.quantity} meals · ` : ""}
                {current.container ? `now in ${unitName(current.container)} since ${fmtTime(tsOf(current.assigned_at))}` : "not in any unit yet"}
              </span>
            </>
          )}
        </Slot>
        <Slot n="2" label="Into unit" empty="Scan a truck, trolley or fridge label" onClear={unit && (() => setUnit(null))}>
          {unit && (
            <>
              <strong>{unit.name}</strong>
              <span className="muted small">
                {kindLabel(unit.kind)} · {unit.code}
              </span>
            </>
          )}
        </Slot>
      </div>

      {current && unit && (
        <div className={`scan-confirm ${moving ? "is-move" : ""}`}>
          {same ? (
            <p>
              <strong>{current.code}</strong> is already in {unit.name}.
            </p>
          ) : moving ? (
            <p className="scan-route">
              Move <strong>{current.code}</strong> from <strong>{unitName(current.container)}</strong> <ArrowRight size={16} aria-hidden="true" /> <strong>{unit.name}</strong>
            </p>
          ) : (
            <p className="scan-route">
              Put <strong>{current.code}</strong> <ArrowRight size={16} aria-hidden="true" /> <strong>{unit.name}</strong>
            </p>
          )}
          <button className="btn btn-primary btn-big" disabled={busy || same} onClick={() => send(unit.code)}>
            {busy ? "Saving…" : moving ? "Confirm move" : "Confirm"}
          </button>
        </div>
      )}

      {current?.container && !unit && (
        <button className="btn btn-secondary" disabled={busy} onClick={() => send(null)}>
          <PackageMinus size={18} /> Take {current.code} out of {unitName(current.container)}
        </button>
      )}

      <label className="check">
        <input type="checkbox" checked={keepUnit} onChange={(e) => setKeepUnit(e.target.checked)} />
        Keep the unit after confirming (to load several batches into it)
      </label>

      {done.length > 0 && (
        <section className="card scan-done" aria-label="Your scans">
          <h3>Your scans</h3>
          <ul>
            {done.map((d) => (
              <li key={d.id}>
                <span className="muted small">{fmtTime(d.at)}</span> {d.text}
              </li>
            ))}
          </ul>
        </section>
      )}
    </div>
  );
}

function Slot({ n, label, empty, onClear, children }) {
  return (
    <div className={`scan-slot ${children ? "filled" : ""}`}>
      <span className="scan-n" aria-hidden="true">
        {n}
      </span>
      <span className="scan-slot-body">
        <span className="scan-slot-label">{label}</span>
        {children || <span className="muted">{empty}</span>}
      </span>
      {onClear && (
        <button className="btn btn-quiet btn-icon" onClick={onClear} aria-label={`Clear ${label.toLowerCase()}`}>
          <X size={16} />
        </button>
      )}
    </div>
  );
}
