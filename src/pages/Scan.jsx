import { useEffect, useMemo, useRef, useState } from "react";
import {
  ArrowRight,
  CheckCircle2,
  LogOut,
  PackageMinus,
  Printer,
  X,
} from "lucide-react";
import QrScanner from "../components/QrScanner.jsx";
import SignIn from "../components/SignIn.jsx";
import BatchForm, { checkInput } from "../components/BatchForm.jsx";
import { Segmented } from "../components/UI.jsx";
import {
  INPUT_STAGE,
  classify,
  fmtQty,
  kindLabel,
  parseScan,
  stageOf,
  tsOf,
  useSession,
  useTracking,
} from "../lib/tracking.js";
import { batchLabel, printLabels } from "../lib/labels.js";
import DispatchForm from "../components/Dispatch.jsx";
import { fmtTime } from "../lib/format.js";

// Phone page for data loggers (#/scan). Three modes:
//   Move       scan a batch label and a unit label (either order), check, confirm. Scanning a batch
//              that is already in a unit moves it (reassignment).
//   New batch  register an ingredient lot, or a production / meal batch by scanning the labels of
//              what went into it; then print its label and put it in a unit.
//   Dispatch   scan a meal batch as it leaves for the aircraft: it goes on its flight and is closed.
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
      {auth.user ? (
        <Scanner auth={auth} route={route} />
      ) : (
        <SignIn
          login={auth.login}
          title="Sign in to scan"
          note="Data loggers register batches and record which batch goes into which truck, trolley or fridge."
        />
      )}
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
  const [mode, setMode] = useState("move"); // "move" | "new" | "dispatch"
  const [ship, setShip] = useState(null); // dispatch mode: the meal batch scanned
  const [newStage, setNewStage] = useState("production");
  const [newInputs, setNewInputs] = useState([]);
  const [created, setCreated] = useState(null); // the batch just registered
  const fromLink = useRef(route.params);

  const unitByCode = useMemo(
    () => Object.fromEntries(data.units.map((u) => [u.code, u])),
    [data.units],
  );
  const unitName = (code) =>
    code ? (unitByCode[code]?.name ?? code) : "no unit";
  // Keep the chosen batch up to date (another logger may have moved it)
  const current = batch
    ? (data.batches.find((b) => b.code === batch.code) ?? batch)
    : null;

  const log = (text, at = Date.now() / 1000) =>
    setDone((d) => [{ id: `${at}-${text}`, text, at }, ...d].slice(0, 10));

  // New batch mode: a scanned label is one of its inputs
  const takeInput = (text) => {
    const scan = parseScan(text);
    if (!scan)
      return setFlash({ tone: "critical", text: "Not a batch QR code" });
    if (
      scan.type === "unit" ||
      (!scan.type &&
        data.units.some((u) => u.code === scan.code) &&
        !data.allBatches.some((b) => b.code === scan.code))
    )
      return setFlash({
        tone: "critical",
        text: `${scan.code} is a unit. Scan the labels of the ${stageOf(INPUT_STAGE[newStage]).plural.toLowerCase()} used.`,
      });
    const r = checkInput(scan.code, newStage, data.allBatches, newInputs);
    if (r.error) return setFlash({ tone: "critical", text: r.error });
    setFlash({ tone: "ok", text: `Added ${r.batch.code} · ${r.batch.name}` });
    setNewInputs((list) => [...list, { code: r.batch.code, amount: "" }]);
  };

  const register = async (body) => {
    try {
      const b = await auth.call("/api/batches", { method: "POST", body });
      setCreated(b);
      window.scrollTo({ top: 0, behavior: "smooth" });
      setFlash({ tone: "ok", text: `Registered ${b.code} · ${b.name}` });
      log(
        `Registered ${stageOf(b.stage).label.toLowerCase()} ${b.code} · ${b.name}${b.inputs.length ? ` (from ${b.inputs.map((i) => i.code).join(", ")})` : ""}`,
        tsOf(b.created_at),
      );
      data.refresh();
      return b;
    } catch (e) {
      // Shown next to the Register button, where the person is looking
      setFlash(null);
      return { error: e.message };
    }
  };

  const take = (text) => {
    if (mode === "new") return takeInput(text);
    if (mode === "dispatch") {
      const r = classify(parseScan(text), data.allBatches, data.units);
      if (r.error) return setFlash({ tone: "critical", text: r.error });
      if (r.type !== "batch") return setFlash({ tone: "critical", text: `${r.item.code} is a unit. Scan the label of the meal batch.` });
      setFlash(null);
      return setShip(r.item);
    }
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
      const r = await auth.call("/api/assignments", {
        method: "POST",
        body: { batch: current.code, container },
      });
      const text = container
        ? r.previous
          ? `Moved ${r.batch} from ${unitName(r.previous)} to ${unitName(container)}`
          : `Put ${r.batch} in ${unitName(container)}`
        : `Took ${r.batch} out of ${unitName(r.previous)}`;
      setFlash({ tone: "ok", text });
      log(text, tsOf(r.assigned_at));
      setBatch(null);
      if (!keepUnit || !container) setUnit(null);
      data.refresh();
    } catch (e) {
      setFlash({ tone: "critical", text: e.message });
    } finally {
      setBusy(false);
    }
  };

  const shipNow = ship ? (data.allBatches.find((b) => b.code === ship.code) ?? ship) : null;
  const dispatch = async (flight) => {
    setBusy(true);
    try {
      const b = await auth.call(`/api/batches/${encodeURIComponent(ship.code)}/dispatch`, { method: "POST", body: flight ? { flight } : {} });
      const text = `Dispatched ${b.code} · ${b.name} on ${b.flight}`;
      setFlash({ tone: "ok", text });
      log(text, tsOf(b.dispatched_at));
      setShip(null);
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
          Can't reach the server ({data.error}). Scans can't be saved until it's
          back.
        </p>
      )}

      <Segmented
        label="Mode"
        options={[
          ["move", "Move a batch"],
          ["new", "New batch"],
          ["dispatch", "Dispatch"],
        ]}
        value={mode}
        onChange={(m) => {
          setMode(m);
          setFlash(null);
          setCreated(null);
          setShip(null);
        }}
      />

      {(mode !== "new" || INPUT_STAGE[newStage]) && (
        <QrScanner onScan={take} paused={busy} />
      )}

      {(mode !== "new" || INPUT_STAGE[newStage]) && (
        <form
          className="scan-type"
          onSubmit={(e) => {
            e.preventDefault();
            if (typed.trim()) take(typed);
            setTyped("");
          }}
        >
          <input
            value={typed}
            onChange={(e) => setTyped(e.target.value)}
            placeholder={
              mode === "new"
                ? "Or type the code of an input, e.g. L-12"
                : mode === "dispatch"
                  ? "Or type the meal batch code, e.g. M-12"
                  : "Or type a code, e.g. M-1042"
            }
            aria-label={
              mode === "new"
                ? "Type the code of an input"
                : "Type a batch or unit code"
            }
            autoCapitalize="characters"
            autoCorrect="off"
          />
          <button className="btn btn-secondary">Add</button>
        </form>
      )}

      {flash && (
        <p
          className={`notice notice-${flash.tone} scan-flash`}
          role={flash.tone === "critical" ? "alert" : "status"}
        >
          {flash.tone === "ok" && <CheckCircle2 size={18} aria-hidden="true" />}
          <span>{flash.text}</span>
        </p>
      )}

      {mode === "dispatch" &&
        (shipNow ? (
          <section className="card" aria-label="Dispatch">
            <DispatchForm key={shipNow.code} b={shipNow} send={dispatch} busy={busy} />
            <button className="btn btn-quiet btn-sm" onClick={() => setShip(null)}>
              <X size={16} /> Scan another batch
            </button>
          </section>
        ) : (
          <p className="muted">
            Scan the label of each meal batch as its trolley leaves for the aircraft. It goes on its flight and is
            closed: it can still be traced, but not scanned again.
          </p>
        ))}

      {mode === "new" && created && (
        <section className="card scan-created" aria-label="Registered">
          <p>
            <strong>
              {created.code} · {created.name}
            </strong>
            <span className="muted small">
              {" "}
              {stageOf(created.stage).label}
              {fmtQty(created) ? ` · ${fmtQty(created)}` : ""}
            </span>
          </p>
          <div className="row-gap">
            <button
              className="btn btn-secondary"
              onClick={() =>
                printLabels([batchLabel(created)]).catch((e) =>
                  setFlash({ tone: "critical", text: e.message }),
                )
              }
            >
              <Printer size={18} /> Print label
            </button>
            <button
              className="btn btn-primary"
              onClick={() => {
                setBatch(created);
                setCreated(null);
                setFlash(null);
                setMode("move");
              }}
            >
              Put it in a unit <ArrowRight size={18} />
            </button>
          </div>
        </section>
      )}

      {mode === "new" && (
        <section className="card">
          <BatchForm
            batches={data.allBatches}
            onSubmit={register}
            stage={newStage}
            setStage={setNewStage}
            inputs={newInputs}
            setInputs={setNewInputs}
            scanning
          />
        </section>
      )}

      {mode === "move" && (
        <>
          <div className="scan-slots">
            <Slot
              n="1"
              label="Batch"
              empty="Scan a batch label"
              onClear={current && (() => setBatch(null))}
            >
              {current && (
                <>
                  <strong>
                    {current.code} · {current.name}
                  </strong>
                  <span className="muted small">
                    {stageOf(current.stage).label} ·{" "}
                    {fmtQty(current) ? `${fmtQty(current)} · ` : ""}
                    {current.container
                      ? `now in ${unitName(current.container)} since ${fmtTime(tsOf(current.assigned_at))}`
                      : "not in any unit yet"}
                  </span>
                </>
              )}
            </Slot>
            <Slot
              n="2"
              label="Into unit"
              empty="Scan a truck, trolley or fridge label"
              onClear={unit && (() => setUnit(null))}
            >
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
                  Move <strong>{current.code}</strong> from{" "}
                  <strong>{unitName(current.container)}</strong>{" "}
                  <ArrowRight size={16} aria-hidden="true" />{" "}
                  <strong>{unit.name}</strong>
                </p>
              ) : (
                <p className="scan-route">
                  Put <strong>{current.code}</strong>{" "}
                  <ArrowRight size={16} aria-hidden="true" />{" "}
                  <strong>{unit.name}</strong>
                </p>
              )}
              <button
                className="btn btn-primary btn-big"
                disabled={busy || same}
                onClick={() => send(unit.code)}
              >
                {busy ? "Saving…" : moving ? "Confirm move" : "Confirm"}
              </button>
            </div>
          )}

          {current?.container && !unit && (
            <button
              className="btn btn-secondary"
              disabled={busy}
              onClick={() => send(null)}
            >
              <PackageMinus size={18} /> Take {current.code} out of{" "}
              {unitName(current.container)}
            </button>
          )}

          <label className="check">
            <input
              type="checkbox"
              checked={keepUnit}
              onChange={(e) => setKeepUnit(e.target.checked)}
            />
            Keep the unit after confirming (to load several batches into it)
          </label>
        </>
      )}

      {done.length > 0 && (
        <section className="card scan-done" aria-label="Your scans">
          <h3>Your scans and registrations</h3>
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
        <button
          className="btn btn-quiet btn-icon"
          onClick={onClear}
          aria-label={`Clear ${label.toLowerCase()}`}
        >
          <X size={16} />
        </button>
      )}
    </div>
  );
}
