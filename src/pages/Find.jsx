import { useEffect, useState } from "react";
import { Camera, CameraOff, ChevronLeft, ScanLine } from "lucide-react";
import { searchAll } from "../components/Shell.jsx";
import { Code, StatusBadge, StatusIcon } from "../components/Badges.jsx";
import BatchView from "../components/BatchView.jsx";
import QrScanner from "../components/QrScanner.jsx";
import { EmptyState, Skeleton } from "../components/UI.jsx";
import { useLiveSpec } from "../lib/backend.js";
import { fmtUntil } from "../lib/format.js";
import { cleanCode, contents, parseScan, stageOf, useTracking } from "../lib/tracking.js";
import { BatchJourney, StageTag, UnitCard } from "./Tracking.jsx";

// What a scanned or typed code is: a real batch / unit from the backend, or a simulated meal
// -> { kind: "batch" | "unit" | "sim", code } or { error }
function lookUp(text, data, ctx) {
  const scan = parseScan(text);
  if (!scan) return { error: "That QR code is not a batch or unit label." };
  const batch = data.allBatches.some((b) => b.code === scan.code);
  const unit = data.units.some((u) => u.code === scan.code);
  if (scan.type !== "unit" && batch) return { kind: "batch", code: scan.code };
  if (scan.type !== "batch" && unit) return { kind: "unit", code: scan.code };
  if (scan.type !== "unit" && ctx.plan?.byCode?.[scan.code]) return { kind: "sim", code: scan.code };
  if (data.status !== "live") return { error: `Can't check ${scan.code}: the backend is not reachable (${data.error ?? "loading"}).` };
  return { error: `${scan.code} is not registered.` };
}

// Find a meal: scan or type, or pick from recent and current batches (DESIGN.md §5.2, §2.7)
export default function Find({ ctx }) {
  const { route, picture, now } = ctx;
  const [q, setQ] = useState(route.params.q ?? "");
  const [camera, setCamera] = useState(false);
  const [err, setErr] = useState(null);
  const data = useTracking(true, 10000);
  const [spec] = useLiveSpec();

  // Open what was scanned or typed; false when the code is not known
  const open = (text) => {
    const r = lookUp(text, data, ctx);
    if (r.error) {
      setErr(r.error);
      return false;
    }
    setErr(null);
    setCamera(false);
    ctx.go("find", r.code, r.kind === "unit" ? { t: "unit" } : {});
    return true;
  };

  // Opened with ?q= (top search bar, USB scanner): an exact backend code opens straight away
  const qParam = route.params.q;
  useEffect(() => {
    if (!qParam || route.arg || data.status !== "live") return;
    const r = lookUp(qParam, data, ctx);
    if (r.kind === "batch" || r.kind === "unit") ctx.go("find", r.code, r.kind === "unit" ? { t: "unit" } : {}, { replace: true });
  }, [qParam, data.status]); // eslint-disable-line react-hooks/exhaustive-deps

  if (route.arg) {
    const code = cleanCode(route.arg);
    const batch = route.params.t !== "unit" && data.allBatches.find((b) => b.code === code);
    const unit = route.params.t === "unit" && contents(data).units.find((u) => u.code === code);
    const sim = ctx.plan?.byCode?.[route.arg];
    let body;
    if (batch) body = <BatchJourney key={batch.code} batch={batch} batches={data.allBatches} units={data.units} />;
    else if (unit) body = <UnitCard u={unit} spec={spec} now={Date.now() / 1000} />;
    else if (sim && ctx.ready) body = <BatchView code={route.arg} ctx={ctx} />;
    else if (data.status === "checking" || !ctx.ready) body = <Skeleton rows={6} />;
    else body = <EmptyState>No {route.params.t === "unit" ? "unit" : "batch"} {code} is registered{data.status === "offline" ? ", or the backend can't be reached" : ""}.</EmptyState>;
    return (
      <div className="page">
        <button className="btn btn-quiet back" onClick={() => history.back()}>
          <ChevronLeft size={18} /> Back
        </button>
        {body}
      </div>
    );
  }

  if (!ctx.ready) return <Skeleton rows={6} />;

  const results = q.trim() ? searchAll(q, ctx).filter((r) => r.type === "Meal") : [];
  const s = q.trim().toLowerCase();
  const real = s ? data.allBatches.filter((b) => [b.code, b.name, b.flight, b.supplier, b.supplier_lot].some((x) => (x ?? "").toLowerCase().includes(s))).slice(0, 12) : [];
  const recent = ctx.recent.map((c) => picture.states[c]).filter(Boolean);
  const active = picture.list.filter((s) => !s.departed).sort((a, b) => (a.batch.flightDeparts ?? 0) - (b.batch.flightDeparts ?? 0));

  const BatchItem = ({ s }) => (
    <li>
      <button className="row-link" onClick={() => ctx.go("find", s.batch.code)}>
        <StatusBadge status={s.status} />
        <span className="strong">{s.batch.meal}</span>
        <Code>{s.batch.code}</Code>
        <span className="muted small">
          {s.place}
          {s.batch.flightNo ? ` · ${s.batch.flightNo} ${fmtUntil(s.batch.flightDeparts, now)}` : ""}
        </span>
      </button>
    </li>
  );

  return (
    <div className="page find">
      <div className="page-head">
        <div>
          <h1>Find a meal</h1>
          <p className="muted">Scan any label (ingredient lot, production batch, meal batch or unit), or type a code, name or flight.</p>
        </div>
        <button className={`btn ${camera ? "btn-secondary" : "btn-primary"}`} onClick={() => (setCamera(!camera), setErr(null))} aria-pressed={camera}>
          {camera ? <CameraOff size={18} /> : <Camera size={18} />} {camera ? "Close camera" : "Scan a label"}
        </button>
      </div>

      {camera && (
        <div className="find-cam">
          <QrScanner onScan={open} />
        </div>
      )}

      <form
        className="scanbox"
        onSubmit={(e) => {
          e.preventDefault();
          if (!q.trim()) return;
          const r = lookUp(q, data, ctx);
          if (!r.error) return open(q);
          const exact = searchAll(q, ctx).find((r) => r.exact && r.type === "Meal");
          if (exact) exact.go();
          else ctx.go("find", null, { q: q.trim() }, { replace: true });
        }}
      >
        <ScanLine size={28} aria-hidden="true" />
        <input
          value={q}
          onChange={(e) => (setQ(e.target.value), setErr(null))}
          placeholder="Scan or type, for example L-1 or M-3"
          aria-label="Batch code, name or flight"
          autoFocus
        />
        <button className="btn btn-primary">Find</button>
      </form>
      {err && (
        <p className="notice notice-critical" role="alert">
          {err}
        </p>
      )}

      {q.trim() && (
        <section className="card">
          <h2>Matches</h2>
          {real.length || results.length ? (
            <ul className="pick">
              {real.map((b) => (
                <li key={b.code}>
                  <button className="row-link" onClick={() => ctx.go("find", b.code)}>
                    <StageTag stage={b.stage} />
                    <span className="strong">{b.name}</span>
                    <Code>{b.code}</Code>
                    <span className="muted small">
                      {stageOf(b.stage).label}
                      {b.flight ? ` · ${b.flight}` : ""}
                      {b.supplier ? ` · ${b.supplier}` : ""}
                      {b.active ? "" : " · closed"}
                    </span>
                  </button>
                </li>
              ))}
              {results.map((r) => (
                <BatchItem key={r.key} s={picture.states[r.key]} />
              ))}
            </ul>
          ) : (
            <EmptyState>Nothing matches “{q.trim()}”. Check the code on the label, or scan it.</EmptyState>
          )}
        </section>
      )}

      <div className="two-col">
        <section className="card">
          <h2>Recently opened</h2>
          {recent.length ? (
            <ul className="pick">
              {recent.map((s) => (
                <BatchItem key={s.batch.code} s={s} />
              ))}
            </ul>
          ) : (
            <EmptyState>Scan a meal's label to see where it has been. The meals you open show up here.</EmptyState>
          )}
        </section>
        <section className="card">
          <h2>
            Meals on the ground now <span className="count">{active.length}</span>
          </h2>
          <ul className="pick">
            {active.map((s) => (
              <BatchItem key={s.batch.code} s={s} />
            ))}
          </ul>
          <p className="muted small">
            <StatusIcon status="info" size={14} /> Sorted by flight departure (simulated example data).
          </p>
        </section>
      </div>
    </div>
  );
}
