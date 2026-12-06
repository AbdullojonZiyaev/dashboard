import { useEffect, useMemo, useRef, useState } from "react";
import { AlertTriangle, Archive, ArchiveRestore, ArrowRight, Download, FileText, Link2, Plane, Printer, QrCode, Search, Smartphone, Trash2, Wheat } from "lucide-react";
import { isFault, statusLabel, useLiveSpec } from "../lib/backend.js";
import { fmtAgo, fmtDateTime, fmtNum, fmtSpan, fmtTime, plural } from "../lib/format.js";
import { downloadBlob } from "../lib/export.js";
import { downloadTraceReport } from "../lib/batchReport.js";
import { buildHash, setParams } from "../lib/router.js";
import { batchLabel, printLabels, unitLabel } from "../lib/labels.js";
import {
  INPUT_STAGE,
  STAGES,
  UNIT_KINDS,
  api,
  batchStays,
  byFlight,
  cleanCode,
  contents,
  fmtQty,
  historyCsv,
  kindLabel,
  missingInputs,
  stageOf,
  stayTemps,
  traceBack,
  traceForward,
  treeBatches,
  tsOf,
  useSession,
  useTracking,
} from "../lib/tracking.js";
import BatchForm, { InputsPicker } from "../components/BatchForm.jsx";
import { codeError, deviceError, passwordError, textError, usernameError } from "../lib/validate.js";
import DataTable from "../components/DataTable.jsx";
import SignIn from "../components/SignIn.jsx";
import { Segmented, Skeleton } from "../components/UI.jsx";
import { DietCell, DietNotices, HalalPicker, MealCodePicker, TagPicker, dietFacts } from "../components/Diet.jsx";
import { blocked } from "../lib/diet.js";
import DispatchForm, { dispatchBlock, dispatchedText } from "../components/Dispatch.jsx";

const VIEWS = [
  ["units", "Storage"],
  ["batches", "Batches"],
  ["flights", "Flights"],
  ["history", "Trace"],
  ["moves", "Latest scans"],
  ["manage", "Manage"],
];
const scanUrl = () => `${location.origin}${location.pathname}#/scan`;
export const historyHref = (code) => buildHash("tracking", null, { v: "history", batch: code });

// Live batch tracking from the backend: the three stages (ingredient lot -> production batch ->
// meal batch), what each was made from, and which unit each one is in, as scanned by the data loggers.
export default function Tracking({ ctx }) {
  const { route } = ctx;
  const v = VIEWS.some(([k]) => k === route.params.v) ? route.params.v : "units";
  const data = useTracking(true, 5000);
  const View = { units: Contents, batches: BatchList, flights: Flights, history: History, moves: Moves }[v];

  return (
    <div className="page">
      <div className="page-head">
        <div>
          <h1>Batch tracking</h1>
          <p className="muted">Ingredient lots, production batches and meal batches: what each was made from, where it is now and which flight it goes on. Live from the backend.</p>
        </div>
        <a className="btn btn-secondary" href="#/scan" target="_blank" rel="noopener">
          <Smartphone size={18} /> Open the scanner
        </a>
      </div>
      <Segmented label="View" options={VIEWS} value={v} onChange={(k) => setParams(route, { v: k === "units" ? null : k, batch: k === "history" ? route.params.batch : null, m: null, stage: null, kind: null, f: null })} />
      {v === "manage" ? (
        <Manage data={data} route={route} />
      ) : data.status === "checking" ? (
        <Skeleton tiles={4} rows={4} />
      ) : data.status === "offline" && !data.at ? (
        <Offline data={data} />
      ) : (
        <>
          {data.status === "offline" && <Offline data={data} />}
          <View data={data} route={route} />
        </>
      )}
    </div>
  );
}

function Offline({ data }) {
  return (
    <p className="notice notice-warning" role="alert">
      Can't reach the backend ({data.error}). Batch tracking needs the backend API running (see the README).
    </p>
  );
}

export function StageTag({ stage }) {
  return <span className={`stage-tag stage-${stage ?? "meal"}`}>{stageOf(stage).short}</span>;
}

function NotLinked({ b }) {
  return missingInputs(b) ? (
    <span className="tone-bad small not-linked" title={`No ${stageOf(INPUT_STAGE[b.stage]).plural.toLowerCase()} linked: it can't be traced back`}>
      <AlertTriangle size={13} aria-hidden="true" /> not traceable
    </span>
  ) : null;
}

const unitNamer = (units) => {
  const names = Object.fromEntries(units.map((u) => [u.code, u.name]));
  return (c) => (c ? (names[c] ?? c) : null);
};

function Expiry({ b, now }) {
  const at = tsOf(b.expires_at);
  if (!at) return <span className="muted">–</span>;
  const left = at - now;
  return (
    <span className={left < 0 ? "tone-bad" : left < 6 * 3600 ? "tone-warn" : ""} title={fmtDateTime(at)}>
      {left < 0 ? `expired ${fmtSpan(-left)} ago` : `in ${fmtSpan(left)}`}
    </span>
  );
}

// ---------- Storage: each unit with its sensor and what is inside ----------

function Contents({ data, route }) {
  const [liveSpec] = useLiveSpec();
  const { units, loose } = contents(data);
  const [allLoose, setAllLoose] = useState(false);
  const kind = route.params.kind ?? "all";
  const kinds = UNIT_KINDS.filter(([k]) => units.some((u) => u.kind === k));
  const shown = kind === "all" ? units : units.filter((u) => u.kind === kind);
  const inUnits = units.reduce((n, u) => n + u.batches.length, 0);
  const hot = units.filter((u) => !isFault(u.sensor?.status) && Number.isFinite(u.sensor?.temperature) && (u.sensor.temperature > liveSpec.usl || u.sensor.temperature < liveSpec.lsl));
  const faulty = units.filter((u) => isFault(u.sensor?.status));
  const lastScan = data.moves[0];
  const now = Date.now() / 1000;

  if (!data.units.length && !data.allBatches.length)
    return (
      <p className="notice">
        Nothing registered yet. An admin adds the units under <strong>Manage</strong> and prints their QR labels; data loggers then register batches and scan them into units with the scanner page on their phone.
      </p>
    );

  return (
    <>
      <section className="stats-row" aria-label="Summary">
        <div className="stat">
          <span className="stat-label">Units</span>
          <span className="stat-value">{units.length}</span>
        </div>
        <div className={`stat ${hot.length ? "stat-warn" : ""}`}>
          <span className="stat-label">
            Outside {liveSpec.lsl}–{liveSpec.usl} °C
          </span>
          <span className="stat-value">{hot.length}</span>
          {faulty.length > 0 && <span className="small tone-bad">{faulty.length} with a sensor error</span>}
        </div>
        <div className="stat">
          <span className="stat-label">Batches in a unit</span>
          <span className="stat-value">{inUnits}</span>
        </div>
        <div className="stat">
          <span className="stat-label">Last scan{lastScan ? ` · ${lastScan.assigned_by}` : ""}</span>
          <span className="stat-value">{lastScan ? fmtAgo(tsOf(lastScan.assigned_at), now) : "–"}</span>
        </div>
      </section>

      {kinds.length > 1 && (
        <Segmented
          label="Type of unit"
          options={[["all", "All"], ...kinds.map(([k, l]) => [k, `${l}s (${units.filter((u) => u.kind === k).length})`])]}
          value={kind}
          onChange={(k) => setParams(route, { kind: k === "all" ? null : k }, { replace: true })}
        />
      )}

      <div className="unit-grid">
        {shown.map((u) => (
          <UnitCard key={u.code} u={u} spec={liveSpec} now={now} />
        ))}
        {!shown.length && <p className="muted">No units of this type.</p>}
      </div>

      {loose.length > 0 && (
        <section className="card">
          <h2>Not in any unit ({loose.length})</h2>
          <p className="muted small">Registered but not scanned into a unit yet, or taken out.</p>
          <ul className="unit-batches">
            {(allLoose ? loose : loose.slice(0, 6)).map((b) => (
              <BatchLine key={b.code} b={b} />
            ))}
          </ul>
          {loose.length > 6 && (
            <button className="btn btn-quiet btn-sm" onClick={() => setAllLoose(!allLoose)}>
              {allLoose ? "Show fewer" : `Show all ${loose.length}`}
            </button>
          )}
        </section>
      )}
    </>
  );
}

export function UnitCard({ u, spec, now, compact }) {
  const t = u.sensor?.temperature;
  const fault = isFault(u.sensor?.status);
  const bad = fault || (Number.isFinite(t) && spec && (t > spec.usl || t < spec.lsl));
  const lastOk = u.sensor && Number.isFinite(u.sensor.last_ok_temperature) ? `last good ${fmtNum(u.sensor.last_ok_temperature, 1, " °C")} ${fmtAgo(tsOf(u.sensor.last_ok_at), now)}` : "no good reading yet";
  const counts = STAGES.map((s) => [s, u.batches.filter((b) => (b.stage ?? "meal") === s.key).length]).filter(([, n]) => n);
  return (
    <section className={`card unit-card ${bad ? "unit-bad" : ""}`} aria-label={u.name}>
      <div className="unit-top">
        <span>
          <strong>{u.name}</strong>
          <span className="muted small">
            {" "}
            · {kindLabel(u.kind)} · {u.code}
          </span>
        </span>
        {fault ? (
          <span className="unit-temp tone-bad" title={`Sensor ${u.device} reports ${u.sensor.status}, ${fmtDateTime(tsOf(u.sensor.last_seen))}`}>
            {statusLabel(u.sensor.status)} <span className="muted small">{lastOk}</span>
          </span>
        ) : u.sensor ? (
          <span className={`unit-temp ${bad ? "tone-bad" : ""}`} title={`Sensor ${u.device}, measured ${fmtDateTime(tsOf(u.sensor.measured_at ?? u.sensor.last_seen))}`}>
            {fmtNum(t, 1, " °C")} <span className="muted small">{fmtAgo(tsOf(u.sensor.measured_at ?? u.sensor.last_seen), now)}</span>
          </span>
        ) : (
          <span className="muted small">{u.device ? `sensor ${u.device}: no data` : "no sensor"}</span>
        )}
      </div>
      <p className="unit-sum">
        {u.batches.length ? (
          <>
            {counts.map(([s, n]) => `${n} ${n === 1 ? s.label.toLowerCase() : s.plural.toLowerCase()}`).join(" · ")}
            {u.meals ? ` · ${u.meals} meals` : ""}
          </>
        ) : (
          <span className="muted">Empty</span>
        )}
      </p>
      {compact && u.batches.length > 0 && <p className="muted small unit-codes">{u.batches.map((b) => b.code).join(", ")}</p>}
      {!compact && u.batches.length > 0 && (
        <ul className="unit-batches">
          {u.batches.map((b) => (
            <BatchLine key={b.code} b={b} />
          ))}
        </ul>
      )}
    </section>
  );
}

function BatchLine({ b }) {
  return (
    <li>
      <span>
        <StageTag stage={b.stage} />{" "}
        <a className="code code-link" href={historyHref(b.code)} title="Trace this batch">
          {b.code}
        </a>{" "}
        {b.name}
        {fmtQty(b) ? <span className="muted"> · {fmtQty(b)}</span> : null}
        {b.flight ? <span className="muted"> · {b.flight}</span> : null} <NotLinked b={b} />
      </span>
      {b.assigned_at && (
        <span className="muted small">
          {b.container ? "in" : "out"} since {fmtTime(tsOf(b.assigned_at))} · {b.assigned_by}
        </span>
      )}
    </li>
  );
}

// ---------- Batches: every batch of every stage ----------

function BatchList({ data, route }) {
  const p = route.params;
  const stage = STAGES.some((s) => s.key === p.stage) ? p.stage : "all";
  const [closed, setClosed] = useState(false);
  const [q, setQ] = useState("");
  const unitName = unitNamer(data.units);
  const now = Date.now() / 1000;
  const pool = closed ? data.allBatches : data.batches;
  const s = q.trim().toLowerCase();
  const rows = pool.filter((b) => (stage === "all" || b.stage === stage) && (!s || [b.code, b.name, b.flight, b.supplier, b.supplier_lot, b.meal_code].some((x) => (x ?? "").toLowerCase().includes(s))));
  const count = (k) => pool.filter((b) => b.stage === k).length;
  const unlinked = data.batches.filter(missingInputs);
  const stuck = blocked(data.batches).filter((b) => b.stage !== "ingredient");

  const columns = [
    { key: "code", label: "Code", render: (b) => <span className="code">{b.code}</span>, sort: (b) => b.code },
    { key: "stage", label: "Stage", render: (b) => <StageTag stage={b.stage} />, sort: (b) => STAGES.findIndex((x) => x.key === b.stage) },
    { key: "name", label: "Name", render: (b) => b.name, sort: (b) => b.name },
    { key: "qty", label: "Quantity", align: "right", render: (b) => fmtQty(b) || "–", sort: (b) => b.quantity },
    {
      key: "from",
      label: "Made from",
      render: (b) => (missingInputs(b) ? <NotLinked b={b} /> : b.inputs?.length ? b.inputs.map((i) => i.code).join(", ") : b.stage === "ingredient" && b.supplier ? <span className="muted">{b.supplier}</span> : "–"),
    },
    { key: "used", label: "Used in", render: (b) => (b.used_in?.length ? b.used_in.join(", ") : b.flight ? <span className="muted">flight {b.flight}</span> : "–") },
    { key: "diet", label: "Allergens", render: (b) => <DietCell b={b} />, sort: (b) => (b.problems?.length ? 0 : 1) },
    { key: "where", label: "Now in", render: (b) => (b.dispatched_at ? <span className="muted">on flight {b.flight}</span> : !b.active ? <span className="muted">closed</span> : (unitName(b.container) ?? <span className="muted">no unit</span>)), sort: (b) => unitName(b.container) ?? "" },
    { key: "exp", label: "Use by", render: (b) => <Expiry b={b} now={now} />, sort: (b) => b.expires_at ?? "9" },
    { key: "made", label: "Registered", render: (b) => fmtDateTime(tsOf(b.created_at)), sort: (b) => b.created_at },
  ];

  return (
    <>
      {stuck.length > 0 && (
        <p className="notice notice-critical" role="alert">
          <AlertTriangle size={18} aria-hidden="true" />
          <span>
            {plural(stuck.length, "batch", "batches")} can't be loaded on a truck or trolley:{" "}
            {stuck
              .slice(0, 6)
              .map((b) => `${b.code}${b.container ? ` (in ${unitName(b.container) ?? b.container})` : ""}`)
              .join(", ")}
            {stuck.length > 6 ? "…" : ""}. Open one to see why (allergen against its special meal, or not halal).
          </span>
        </p>
      )}
      {unlinked.length > 0 && (
        <p className="notice notice-warning">
          <AlertTriangle size={18} aria-hidden="true" />
          <span>
            {plural(unlinked.length, "batch", "batches")} can't be traced back because nothing is linked to {unlinked.length === 1 ? "it" : "them"}:{" "}
            {unlinked
              .slice(0, 6)
              .map((b) => b.code)
              .join(", ")}
            {unlinked.length > 6 ? "…" : ""}. Link the inputs under Manage → Batches.
          </span>
        </p>
      )}
      <div className="list-tools">
        <Segmented label="Stage" options={[["all", `All (${pool.length})`], ...STAGES.map((x) => [x.key, `${x.plural} (${count(x.key)})`])]} value={stage} onChange={(k) => setParams(route, { stage: k === "all" ? null : k }, { replace: true })} />
        <label className="history-search list-search">
          <Search size={18} aria-hidden="true" />
          <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Code, name, flight or supplier" aria-label="Search batches" />
        </label>
        <label className="check">
          <input type="checkbox" checked={closed} onChange={(e) => setClosed(e.target.checked)} /> Show closed
        </label>
      </div>
      <section className="card flush">
        <DataTable
          label="Batches"
          columns={columns}
          rows={rows}
          rowKey={(b) => b.code}
          rowClass={(b) => (b.active ? "" : "row-off")}
          keyboard={false}
          onOpen={(b) => setParams(route, { v: "history", batch: b.code, stage: null })}
          defaultSort={{ key: "made", dir: "desc" }}
          empty={s ? `No batch matches “${q}”.` : "No batches of this stage yet."}
        />
        <p className="muted small padded">Click a batch to trace it: what it was made from, what it went into and where it has been.</p>
      </section>
    </>
  );
}

// ---------- Flights: meal batches by flight ----------

const LOADED = new Set(["trolley", "truck"]);

function Flights({ data }) {
  const now = Date.now() / 1000;
  const unitOf = (c) => data.units.find((u) => u.code === c);
  const byCode = useMemo(() => new Map(data.allBatches.map((b) => [b.code, b])), [data.allBatches]);
  // Open meal batches, and those dispatched in the last 2 days (so a flight shows what went on it)
  const groups = byFlight([...data.batches, ...data.allBatches.filter((b) => !b.active && b.dispatched_at && now - tsOf(b.dispatched_at) < 2 * 86400)]);

  if (!groups.length) return <p className="notice">No meal batches yet. Meal batches are registered on the scanner page (or under Manage) with the flight they are for.</p>;

  return (
    <div className="flight-grid">
      {groups.map((g) => {
        const gone = g.batches.filter((b) => b.dispatched_at);
        const loaded = g.batches.filter((b) => b.dispatched_at || LOADED.has(unitOf(b.container)?.kind));
        const expired = g.batches.filter((b) => !b.dispatched_at && tsOf(b.expires_at) && tsOf(b.expires_at) < now);
        const unlinked = g.batches.filter(missingInputs);
        const lots = new Set(g.batches.flatMap((b) => treeBatches(traceBack(b.code, byCode)).filter((n) => n.batch?.stage === "ingredient").map((n) => n.code)));
        const status = gone.length === g.batches.length ? ["ok", "Dispatched"] : expired.length ? ["bad", "Expired meals"] : loaded.length < g.batches.length ? ["warn", `${g.batches.length - loaded.length} not loaded`] : unlinked.length ? ["warn", "Not fully traceable"] : ["ok", "Loaded"];
        return (
          <section key={g.flight ?? "-"} className="card flight-card" aria-label={g.flight ? `Flight ${g.flight}` : "No flight"}>
            <div className="card-head">
              <h2>
                <Plane size={18} aria-hidden="true" /> {g.flight ?? "No flight set"}
              </h2>
              {g.flight && <span className={`pill pill-${status[0]}`}>{status[1]}</span>}
            </div>
            <p className="unit-sum">
              {plural(g.batches.length, "meal batch", "meal batches")}
              {g.meals ? ` · ${g.meals} meals` : ""} · {loaded.length} of {g.batches.length} on a trolley or truck
              {gone.length ? ` · ${gone.length} dispatched` : ""}
            </p>
            <p className="muted small">Made with {plural(lots.size, "ingredient lot")}.</p>
            <ul className="unit-batches">
              {g.batches.map((b) => (
                <li key={b.code}>
                  <span>
                    <a className="code code-link" href={historyHref(b.code)}>
                      {b.code}
                    </a>{" "}
                    {b.name}
                    {fmtQty(b) ? <span className="muted"> · {fmtQty(b)}</span> : null} <NotLinked b={b} />
                  </span>
                  <span className="muted small">
                    {b.dispatched_at ? (
                      dispatchedText(b)
                    ) : (
                      <>
                        {b.container ? `in ${unitOf(b.container)?.name ?? b.container}` : "not in a unit"} · use by <Expiry b={b} now={now} />
                      </>
                    )}
                  </span>
                </li>
              ))}
            </ul>
          </section>
        );
      })}
    </div>
  );
}

// ---------- Latest scans ----------

function Moves({ data, route }) {
  const name = unitNamer(data.units);
  const columns = [
    { key: "at", label: "Time", render: (m) => fmtDateTime(tsOf(m.assigned_at)), sort: (m) => m.assigned_at },
    {
      key: "batch",
      label: "Batch",
      render: (m) => (
        <span>
          <StageTag stage={m.stage} /> <span className="code">{m.batch}</span>
        </span>
      ),
      sort: (m) => m.batch,
    },
    { key: "name", label: "Name", render: (m) => m.name },
    {
      key: "move",
      label: "Move",
      render: (m) => (
        <span className="move">
          {m.previous ? name(m.previous) : <span className="muted">new</span>} <ArrowRight size={14} aria-hidden="true" /> {m.container ? name(m.container) : <span className="muted">taken out</span>}
        </span>
      ),
    },
    { key: "by", label: "Scanned by", render: (m) => m.assigned_by, sort: (m) => m.assigned_by },
  ];
  return (
    <section className="card flush">
      <DataTable label="Latest scans" columns={columns} rows={data.moves} rowKey={(m) => m.id} keyboard={false} onOpen={(m) => setParams(route, { v: "history", batch: m.batch })} defaultSort={{ key: "at", dir: "desc" }} empty="No scans yet." />
      <p className="muted small padded">The 30 latest scans. Click one to trace that batch.</p>
    </section>
  );
}

// ---------- Trace: one batch's inputs, outputs and moves ----------

function usePoll(fn, deps, ms = 10000) {
  const [state, setState] = useState({ data: null, error: null });
  useEffect(() => {
    let stop = false;
    const load = () => fn().then((d) => !stop && setState({ data: d, error: null }), (e) => !stop && setState((s) => ({ ...s, error: e.message })));
    load();
    const t = setInterval(load, ms);
    return () => {
      stop = true;
      clearInterval(t);
    };
  }, deps); // eslint-disable-line react-hooks/exhaustive-deps
  return state;
}

function History({ data, route }) {
  const code = route.params.batch ? cleanCode(route.params.batch) : null;
  // Out-of-service units too: old stays were in them
  const allUnits = usePoll(() => api("/api/containers?include_inactive=true"), [], 30000);
  const units = allUnits.data ?? data.units;
  const batches = data.allBatches;
  const batch = code ? batches.find((b) => b.code === code) : null;

  return (
    <>
      <BatchPicker batches={batches} units={units} value={code} onPick={(c) => setParams(route, { batch: c })} />
      {code && !batch && <p className="notice notice-warning">No batch {code} is registered.</p>}
      {batch && <BatchJourney key={batch.code} batch={batch} batches={batches} units={units} />}
      {!code && <p className="muted">Pick a batch to trace it: back to the ingredient lots and suppliers it came from, forward to the meals and flights it went into, and every unit it has been in, with the temperature there.</p>}
    </>
  );
}

function BatchPicker({ batches, units, value, onPick }) {
  const [q, setQ] = useState("");
  const [open, setOpen] = useState(!value);
  const name = (c) => units.find((u) => u.code === c)?.name ?? c;
  const s = q.trim().toLowerCase();
  const hits = batches.filter((b) => !s || [b.code, b.name, b.flight, b.supplier, b.supplier_lot].some((x) => (x ?? "").toLowerCase().includes(s))).slice(0, 12);
  return (
    <section className="card picker-card">
      <label className="history-search">
        <Search size={18} aria-hidden="true" />
        <input
          value={q}
          onChange={(e) => {
            setQ(e.target.value);
            setOpen(true);
          }}
          onFocus={() => setOpen(true)}
          placeholder="Batch code, name, flight or supplier"
          aria-label="Find a batch"
        />
      </label>
      {open && (
        <ul className="history-hits">
          {hits.map((b) => (
            <li key={b.code}>
              <button
                className={b.code === value ? "active" : ""}
                onClick={() => {
                  onPick(b.code);
                  setOpen(false);
                  setQ("");
                }}
              >
                <span className="hit-code">
                  <StageTag stage={b.stage} /> <span className="code">{b.code}</span>
                </span>
                <span className="hit-meal">{b.name}</span>
                <span className="muted small">{!b.active ? "closed" : b.container ? `in ${name(b.container)}` : "not in a unit"}</span>
              </button>
            </li>
          ))}
          {!hits.length && <li className="muted small">No batch matches “{q}”.</li>}
        </ul>
      )}
    </section>
  );
}

// Inputs (back) or outputs (forward) of a batch, as a nested list
function TraceTree({ node, dir, unitName }) {
  if (!node.children.length) return null;
  return (
    <ul className="trace-tree">
      {node.children.map((c) => {
        const b = c.batch;
        const meta = [
          dir === "back" && c.amount ? `${c.amount}${b?.quantity_unit ? ` ${b.quantity_unit}` : ""} used` : fmtQty(b),
          b?.supplier && `from ${b.supplier}${b.supplier_lot ? ` (lot ${b.supplier_lot})` : ""}`,
          b?.flight && `flight ${b.flight}`,
          b && (!b.active ? "closed" : b.container ? `in ${unitName(b.container)}` : null),
        ].filter(Boolean);
        return (
          <li key={c.code}>
            <div className="trace-node">
              {b && <StageTag stage={b.stage} />}
              <a className="code code-link" href={historyHref(c.code)}>
                {c.code}
              </a>
              <span>{b ? b.name : <span className="tone-bad">not registered</span>}</span>
              {meta.length > 0 && <span className="muted small">{meta.join(" · ")}</span>}
              {b && dir === "back" && <NotLinked b={b} />}
            </div>
            <TraceTree node={c} dir={dir} unitName={unitName} />
          </li>
        );
      })}
    </ul>
  );
}

// Download the trace of one batch as a PDF (Reports has the same)
function TraceReportButton({ batch, batches, spec }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);
  return (
    <>
      <button
        className="btn btn-secondary btn-sm"
        disabled={busy}
        onClick={async () => {
          setBusy(true);
          setError(null);
          try {
            await downloadTraceReport({ batch, batches, spec });
          } catch (e) {
            setError(e.message);
          } finally {
            setBusy(false);
          }
        }}
      >
        <FileText size={16} /> {busy ? "Preparing…" : "Trace report"}
      </button>
      {error && <span className="tone-bad small">{error}</span>}
    </>
  );
}

export function BatchJourney({ batch, batches, units }) {
  const [spec] = useLiveSpec();
  const moves = usePoll(() => api(`/api/assignments?batch=${encodeURIComponent(batch.code)}&limit=1000`), [batch.code]);
  const stays = moves.data ? batchStays(moves.data) : [];
  const unitOf = (c) => units.find((u) => u.code === c);
  const name = (c) => (c ? (unitOf(c)?.name ?? c) : "not in any unit");
  const now = Date.now() / 1000;
  const byCode = useMemo(() => new Map(batches.map((b) => [b.code, b])), [batches]);
  const back = traceBack(batch.code, byCode);
  const fwd = traceForward(batch.code, byCode);

  // Temperature for each stay in a unit that has a sensor
  const [temps, setTemps] = useState({});
  const staysKey = stays.map((s) => `${s.id}:${s.to ?? ""}`).join(",");
  useEffect(() => {
    let stop = false;
    (async () => {
      const out = {};
      for (const s of stays) {
        const device = s.unit && unitOf(s.unit)?.device;
        if (!device) continue;
        try {
          const rows = await api(`/api/readings?device=${encodeURIComponent(device)}&since=${encodeURIComponent(new Date(s.from * 1000).toISOString())}&limit=5000`);
          out[s.id] = { ...stayTemps(rows, s.from, s.to, spec), device, capped: rows.length >= 5000 };
        } catch {
          out[s.id] = { n: 0, device, error: true };
        }
      }
      if (!stop) setTemps(out);
    })();
    return () => {
      stop = true;
    };
  }, [staysKey, spec.lsl, spec.usl]); // eslint-disable-line react-hooks/exhaustive-deps

  const totalIn = stays.filter((s) => s.unit).reduce((a, s) => a + ((s.to ?? now) - s.from), 0);
  const hot = stays.filter((s) => temps[s.id]?.outside > 0);
  const current = stays[stays.length - 1];

  // Downstream (what a recall of this batch would hit) and upstream (lots and suppliers)
  const down = treeBatches(fwd)
    .map((n) => n.batch)
    .filter(Boolean);
  const meals = [...new Map(down.filter((b) => b.stage === "meal").map((b) => [b.code, b])).values()];
  const flights = [...new Set(meals.map((b) => b.flight).filter(Boolean))].sort();
  const up = treeBatches(back)
    .map((n) => n.batch)
    .filter(Boolean);
  const lots = [...new Map(up.filter((b) => b.stage === "ingredient").map((b) => [b.code, b])).values()];
  const suppliers = [...new Set(lots.map((b) => b.supplier).filter(Boolean))];
  const gaps = [...new Map([batch, ...up].filter(missingInputs).map((b) => [b.code, b])).values()];

  const download = () => {
    const csv = historyCsv(batch, stays, name, temps);
    downloadBlob(new Blob([csv], { type: "text/csv;charset=utf-8" }), `batch-${batch.code}-history.csv`);
  };

  return (
    <>
      <section className="card">
        <div className="card-head">
          <h2>
            <StageTag stage={batch.stage} /> <span className="code">{batch.code}</span> {batch.name}
          </h2>
          <span className="row-gap">
            <button className="btn btn-secondary btn-sm" onClick={() => printLabels([batchLabel(batch)])}>
              <QrCode size={16} /> Label
            </button>
            <button className="btn btn-secondary btn-sm" onClick={download} disabled={!stays.length}>
              <Download size={16} /> Moves CSV
            </button>
            <TraceReportButton batch={batch} batches={batches} spec={spec} />
          </span>
        </div>
        <dl className="facts history-facts">
          <div>
            <dt>Stage</dt>
            <dd>{stageOf(batch.stage).label}</dd>
          </div>
          <div>
            <dt>Now</dt>
            <dd>{batch.dispatched_at ? dispatchedText(batch) : !batch.active ? "Closed" : current ? (current.unit ? `In ${name(current.unit)}` : "Not in any unit") : "Never scanned into a unit"}</dd>
          </div>
          <div>
            <dt>Quantity</dt>
            <dd>{fmtQty(batch) || "–"}</dd>
          </div>
          {batch.stage === "ingredient" && (
            <div>
              <dt>Supplier</dt>
              <dd>{batch.supplier ? `${batch.supplier}${batch.supplier_lot ? `, lot ${batch.supplier_lot}` : ""}` : "–"}</dd>
            </div>
          )}
          {batch.stage === "meal" && (
            <div>
              <dt>Flight</dt>
              <dd>{batch.flight ?? "–"}</dd>
            </div>
          )}
          <div>
            <dt>Use by</dt>
            <dd>{batch.expires_at ? <Expiry b={batch} now={now} /> : "–"}</dd>
          </div>
          {dietFacts(batch).map(([k, val]) => (
            <div key={k}>
              <dt>{k}</dt>
              <dd>{val}</dd>
            </div>
          ))}
          <div>
            <dt>Registered</dt>
            <dd>{fmtDateTime(tsOf(batch.created_at))}</dd>
          </div>
          <div>
            <dt>Time in units</dt>
            <dd>{stays.length ? fmtSpan(totalIn) : "–"}</dd>
          </div>
          <div>
            <dt>Temperature</dt>
            <dd className={hot.length ? "tone-bad" : ""}>{hot.length ? `Outside ${spec.lsl}–${spec.usl} °C in ${plural(hot.length, "unit")}` : Object.values(temps).some((t) => t.n) ? `Within ${spec.lsl}–${spec.usl} °C` : "No sensor data"}</dd>
          </div>
        </dl>
        <DietNotices b={batch} loadedIn={batch.active && current?.unit && ["truck", "trolley"].includes(unitOf(current.unit)?.kind) ? name(current.unit) : null} />
      </section>

      <div className="trace-cols">
        <section className="card">
          <h2>Made from</h2>
          {batch.stage === "ingredient" ? (
            <p className="muted">
              An ingredient lot, received {batch.supplier ? `from ${batch.supplier}` : "from a supplier"}
              {batch.supplier_lot ? ` (their lot ${batch.supplier_lot})` : ""}.
            </p>
          ) : (
            <>
              {gaps.length > 0 && (
                <p className="notice notice-warning">
                  <AlertTriangle size={18} aria-hidden="true" />
                  <span>Incomplete: nothing is linked to {gaps.map((b) => b.code).join(", ")}, so ingredients may be missing from this trace.</span>
                </p>
              )}
              {lots.length > 0 && (
                <p className="unit-sum">
                  {plural(lots.length, "ingredient lot")}
                  {suppliers.length ? ` from ${suppliers.join(", ")}` : ""}
                </p>
              )}
              <TraceTree node={back} dir="back" unitName={name} />
            </>
          )}
        </section>
        <section className="card">
          <h2>Went into</h2>
          {batch.stage === "meal" ? (
            <p className="muted">{batch.flight ? `Meals for flight ${batch.flight}.` : "A meal batch; no flight set."}</p>
          ) : !down.length ? (
            <p className="muted">Not used in any {batch.stage === "ingredient" ? "production batch" : "meal batch"} yet.</p>
          ) : (
            <>
              <p className="unit-sum">
                {meals.length ? `${plural(meals.length, "meal batch", "meal batches")} (${meals.reduce((n, b) => n + (b.quantity_unit === "meals" ? (b.quantity ?? 0) : 0), 0)} meals)` : "No meal batches yet"}
                {flights.length ? ` · ${flights.length === 1 ? "flight" : "flights"} ${flights.join(", ")}` : ""}
              </p>
              <p className="muted small">If this {stageOf(batch.stage).label.toLowerCase()} is recalled, these are the batches and flights affected.</p>
              <TraceTree node={fwd} dir="fwd" unitName={name} />
            </>
          )}
        </section>
      </div>

      <section className="card">
        <h2>Where it has been</h2>
        {moves.error && <p className="notice notice-warning">Can't load the moves ({moves.error}).</p>}
        {!moves.data && !moves.error && <Skeleton rows={3} />}
        <ol className="timeline history-tl">
          <li className="tl tl-info">
            <span className="tl-dot" aria-hidden="true" />
            <div className="tl-body">
              <div className="tl-line">
                <span className="tl-label">Registered</span>
                <span className="tl-time" title={fmtDateTime(tsOf(batch.created_at))}>
                  {fmtDateTime(tsOf(batch.created_at))}
                </span>
              </div>
            </div>
          </li>
          {stays.map((s, i) => {
            const t = temps[s.id];
            const end = s.to ?? now;
            const tone = !s.unit ? "info" : t?.outside > 0 ? "critical" : "ok";
            const u = s.unit && unitOf(s.unit);
            return (
              <li key={s.id} className={`tl tl-${tone} ${s.to === null ? "tl-now" : ""}`}>
                <span className="tl-dot" aria-hidden="true" />
                <div className="tl-body">
                  <div className="tl-line">
                    <span className="tl-label">
                      {s.unit ? `In ${name(s.unit)}` : "Taken out (not in any unit)"}
                      {s.to === null && <span className="live-tag">now</span>}
                    </span>
                    <span className="tl-time" title={fmtDateTime(s.from)}>
                      {fmtDateTime(s.from)}
                    </span>
                  </div>
                  <div className="tl-meta">
                    <span>
                      {i === 0 ? "First scan" : s.previous ? `From ${name(s.previous)}` : "After being out of any unit"} · by {s.by}
                    </span>
                    {u && (
                      <span>
                        {kindLabel(u.kind)} · {u.code}
                      </span>
                    )}
                    <span>{s.to === null ? `for ${fmtSpan(end - s.from)} so far` : `for ${fmtSpan(end - s.from)}, until ${fmtTime(s.to)}`}</span>
                  </div>
                  {s.unit && (
                    <div className={`tl-meta ${t?.outside ? "tone-bad" : ""}`}>
                      {!u?.device ? (
                        <span>No sensor in this unit</span>
                      ) : !t ? (
                        <span>Loading temperature…</span>
                      ) : t.n ? (
                        <span>
                          {fmtNum(t.min, 1)}–{fmtNum(t.max, 1)} °C, average {fmtNum(t.avg, 1)} °C · {plural(t.n, "reading")}
                          {t.outside ? ` · ${t.outside} outside ${spec.lsl}–${spec.usl} °C` : ""}
                          {t.capped ? " · first 5000 only" : ""}
                        </span>
                      ) : (
                        <span>
                          No readings from sensor {u.device} during this time{t.error ? " (couldn't load)" : ""}
                        </span>
                      )}
                    </div>
                  )}
                </div>
              </li>
            );
          })}
        </ol>
        {moves.data && !stays.length && <p className="muted">Not scanned into any unit yet.</p>}
      </section>
    </>
  );
}

// ---------- Manage (admins) ----------

const MANAGE = [
  ["batches", "Batches"],
  ["units", "Units"],
  ["closed", "Closed"],
  ["accounts", "Accounts"],
];

function Manage({ data, route }) {
  const auth = useSession();
  if (!auth.user) return <SignIn login={auth.login} title="Sign in as an admin" note="Admins register units and batches, link batches to what they were made from, print QR labels and manage the data logger accounts." />;
  if (auth.user.role !== "admin")
    return (
      <p className="notice notice-warning">
        Signed in as {auth.user.name}, a data logger. Data loggers register and move batches on the scanner page; only admins can manage the lists here.{" "}
        <button className="btn btn-quiet btn-sm" onClick={auth.logout}>
          Sign out
        </button>
      </p>
    );
  return <AdminPanel auth={auth} data={data} route={route} />;
}

function useAdminList(auth, path, tick) {
  const [rows, setRows] = useState(null);
  const [error, setError] = useState(null);
  useEffect(() => {
    auth.call(path).then(setRows, (e) => setError(e.message));
  }, [path, tick]); // eslint-disable-line react-hooks/exhaustive-deps
  return { rows, error };
}

function AdminPanel({ auth, data, route }) {
  const m = MANAGE.some(([k]) => k === route.params.m) ? route.params.m : "batches";
  const [tick, setTick] = useState(0);
  const [msg, setMsg] = useState(null);
  // The result shows above the lists: bring it into view when a button far down the table was used
  const msgRef = useRef(null);
  useEffect(() => {
    msgRef.current?.scrollIntoView({ block: "nearest", behavior: "smooth" });
  }, [msg]);

  // Run a change, show the result, reload the lists. Returns the result (truthy) when it worked.
  const run = async (fn, ok) => {
    try {
      const r = await fn();
      setMsg({ tone: "ok", text: typeof ok === "function" ? ok(r) : ok });
      setTick((t) => t + 1);
      data.refresh();
      return r ?? true;
    } catch (e) {
      setMsg({ tone: "critical", text: e.message });
      return false;
    }
  };
  const print = (items) => printLabels(items).catch((e) => setMsg({ tone: "critical", text: e.message }));
  const patch = (path, body, ok) => run(() => auth.call(path, { method: "PATCH", body }), ok);
  const props = { auth, data, tick, run, print, patch };

  return (
    <>
      <div className="manage-head">
        <Segmented
          label="Manage"
          options={MANAGE}
          value={m}
          onChange={(k) => {
            setMsg(null);
            setParams(route, { m: k === "batches" ? null : k });
          }}
        />
        <p className="muted small">
          Signed in as {auth.user.name} (admin).{" "}
          <button className="btn btn-quiet btn-sm" onClick={auth.logout}>
            Sign out
          </button>
          <br />
          Scanner for the data loggers: <span className="code">{scanUrl()}</span>
        </p>
      </div>
      {msg && (
        <p ref={msgRef} className={`notice notice-${msg.tone}`} role={msg.tone === "critical" ? "alert" : "status"}>
          {msg.text}
        </p>
      )}
      {m === "batches" ? <ManageBatches {...props} /> : m === "units" ? <ManageUnits {...props} /> : m === "closed" ? <ManageClosed {...props} /> : <ManageAccounts {...props} />}
    </>
  );
}

const enc = encodeURIComponent;
const MONTH = 30 * 86400;
// Short tab names, so the tabs fit on a phone
const STAGE_TAB = { ingredient: "Lots", production: "Production", meal: "Meals" };

function ManageBatches({ data, run, print, patch, auth }) {
  const [stage, setStage] = useState("ingredient");
  const [adding, setAdding] = useState(false);
  const [linking, setLinking] = useState(null); // code of the batch getting more inputs
  const [linkInputs, setLinkInputs] = useState([]);
  const [editing, setEditing] = useState(null); // code of the batch whose allergens / meal code are being changed
  const [shipping, setShipping] = useState(null); // code of the meal batch being dispatched
  const all = data.allBatches;
  const open = all.filter((b) => b.active);
  const rows = open.filter((b) => b.stage === stage);
  const linkBatch = linking && all.find((b) => b.code === linking);
  const editBatch = editing && all.find((b) => b.code === editing);
  const shipBatch = shipping && all.find((b) => b.code === shipping);
  const st = stageOf(stage);

  const columns = [
    { key: "code", label: "Code", render: (b) => <span className="code">{b.code}</span>, sort: (b) => b.code },
    { key: "name", label: stage === "ingredient" ? "Ingredient" : stage === "production" ? "Dish" : "Meal", render: (b) => b.name, sort: (b) => b.name },
    { key: "qty", label: "Quantity", align: "right", render: (b) => fmtQty(b) || "–", sort: (b) => b.quantity },
    stage === "ingredient"
      ? { key: "sup", label: "Supplier", render: (b) => [b.supplier, b.supplier_lot].filter(Boolean).join(" · ") || "–", sort: (b) => b.supplier ?? "" }
      : { key: "from", label: "Made from", render: (b) => (missingInputs(b) ? <NotLinked b={b} /> : (b.inputs ?? []).map((i) => i.code).join(", ")) },
    stage === "meal"
      ? { key: "flight", label: "Flight", render: (b) => b.flight ?? "–", sort: (b) => b.flight ?? "" }
      : { key: "into", label: "Went into", render: (b) => (b.used_in ?? []).join(", ") || "–" },
    { key: "diet", label: stage === "meal" ? "Special meal · allergens" : "Allergens", render: (b) => <DietCell b={b} />, sort: (b) => (b.problems?.length ? 0 : 1) },
    { key: "exp", label: "Use by", render: (b) => (b.expires_at ? fmtDateTime(tsOf(b.expires_at)) : "–"), sort: (b) => b.expires_at ?? "" },
    {
      key: "act",
      label: "",
      render: (b) => (
        <span className="row-gap">
          <button className="btn btn-quiet btn-sm" onClick={() => print([batchLabel(b)])}>
            <QrCode size={14} /> Label
          </button>
          {b.stage !== "production" && (
            <button
              className="btn btn-quiet btn-sm"
              onClick={() => {
                setEditing(b.code);
                setLinking(null);
                window.scrollTo({ top: 0, behavior: "smooth" });
              }}
            >
              <Wheat size={14} /> {b.stage === "meal" ? "Meal code" : "Allergens"}
            </button>
          )}
          {INPUT_STAGE[b.stage] && (
            <button
              className="btn btn-quiet btn-sm"
              onClick={() => {
                setEditing(null);
                setLinking(b.code);
                setLinkInputs([]);
                window.scrollTo({ top: 0, behavior: "smooth" });
              }}
            >
              <Link2 size={14} /> Link
            </button>
          )}
          {b.stage === "meal" && (
            <button
              className="btn btn-quiet btn-sm"
              title={dispatchBlock(b) ?? "Put it on its flight and close it"}
              onClick={() => {
                setShipping(b.code);
                setEditing(null);
                setLinking(null);
                window.scrollTo({ top: 0, behavior: "smooth" });
              }}
            >
              <Plane size={14} /> Dispatch
            </button>
          )}
          <button className="btn btn-quiet btn-sm" onClick={() => patch(`/api/batches/${enc(b.code)}`, { active: false }, `${b.code} closed. It is in the Closed tab now.`)}>
            <Archive size={14} /> Close
          </button>
          <DeleteBatch b={b} run={run} auth={auth} />
        </span>
      ),
    },
  ];

  return (
    <>
      <section className="card">
        <div className="card-head">
          <h2>Register a batch</h2>
          <button className="btn btn-secondary btn-sm" onClick={() => setAdding(!adding)} aria-expanded={adding}>
            {adding ? "Close" : "New batch"}
          </button>
        </div>
        {adding ? (
          <BatchForm
            batches={all}
            onSubmit={async (body) => {
              const b = await run(() => auth.call("/api/batches", { method: "POST", body }), (b) => `${stageOf(b.stage).label} ${b.code} registered. Print its label from the table below.`);
              if (b) setStage(b.stage);
              return b;
            }}
          />
        ) : (
          <p className="muted small">Data loggers usually do this on the scanner page, scanning the labels of what went in. Use this for corrections or to register without a phone.</p>
        )}
      </section>

      {shipBatch && (
        <section className="card">
          <div className="card-head">
            <h2>Dispatch to the flight</h2>
            <button className="btn btn-quiet btn-sm" onClick={() => setShipping(null)}>
              Cancel
            </button>
          </div>
          <DispatchForm
            key={shipBatch.code}
            b={shipBatch}
            send={async (flight) => {
              const ok = await run(
                () => auth.call(`/api/batches/${enc(shipBatch.code)}/dispatch`, { method: "POST", body: flight ? { flight } : {} }),
                (r) => `${r.code} dispatched on ${r.flight}. It is in the Closed tab now (Reopen undoes it).`,
              );
              if (ok) setShipping(null);
            }}
          />
        </section>
      )}

      {editBatch && <DietEditor key={editBatch.code} b={editBatch} patch={patch} close={() => setEditing(null)} />}

      {linkBatch && (
        <section className="card">
          <div className="card-head">
            <h2>
              Link to <span className="code">{linkBatch.code}</span> {linkBatch.name}
            </h2>
            <button className="btn btn-quiet btn-sm" onClick={() => setLinking(null)}>
              Cancel
            </button>
          </div>
          {linkBatch.inputs?.length > 0 && <p className="muted small">Already linked: {linkBatch.inputs.map((i) => i.code).join(", ")}</p>}
          <InputsPicker stage={linkBatch.stage} batches={all.filter((b) => !linkBatch.inputs?.some((i) => i.code === b.code))} inputs={linkInputs} setInputs={setLinkInputs} />
          <button
            className="btn btn-primary"
            disabled={!linkInputs.length || linkInputs.some((i) => i.amount !== "" && !(Number(i.amount) > 0))}
            onClick={async () => {
              const ok = await run(
                () => auth.call(`/api/batches/${enc(linkBatch.code)}/inputs`, { method: "POST", body: { inputs: linkInputs.map((i) => ({ code: i.code, amount: i.amount === "" ? null : Number(i.amount) })) } }),
                `Linked ${linkInputs.map((i) => i.code).join(", ")} to ${linkBatch.code}`,
              );
              if (ok) setLinking(null);
            }}
          >
            Save links
          </button>
        </section>
      )}

      <section className="card">
        <div className="card-head">
          <h2>Open {st.plural.toLowerCase()}</h2>
          <button className="btn btn-secondary btn-sm" disabled={!rows.length} onClick={() => print(rows.map(batchLabel))}>
            <Printer size={16} /> Print {plural(rows.length, "label")}
          </button>
        </div>
        <Segmented label="Stage" options={STAGES.map((s) => [s.key, `${STAGE_TAB[s.key]} (${open.filter((b) => b.stage === s.key).length})`])} value={stage} onChange={setStage} />
        <DataTable label={st.plural} columns={columns} rows={rows} rowKey={(b) => b.code} keyboard={false} defaultSort={{ key: "code", dir: "asc" }} empty={`No open ${st.plural.toLowerCase()}. Closed ones are in the Closed tab.`} />
      </section>
    </>
  );
}

// Change what an ingredient lot contains and its halal certificate, or a meal batch's special meal code.
// A lot is always saved (a supplier may report an allergen late); the batches made from it that now
// break their rules are listed, and they can't be loaded until sorted out.
const HALAL_KEY = (h) => (h === true ? "yes" : h === false ? "no" : "unknown");
const HALAL_VALUE = { yes: true, no: false, unknown: null };

function DietEditor({ b, patch, close }) {
  const [contains, setContains] = useState(b.contains ?? []);
  const [may, setMay] = useState(b.may_contain ?? []);
  const [halal, setHalal] = useState(HALAL_KEY(b.halal));
  const [code, setCode] = useState(b.meal_code ?? "");
  const lot = b.stage === "ingredient";
  const save = async () => {
    const body = lot ? { contains, may_contain: may, halal: HALAL_VALUE[halal] } : { meal_code: code || null };
    const ok = await patch(`/api/batches/${enc(b.code)}`, body, (r) => {
      const hit = r?.affected ?? [];
      if (!hit.length) return `${b.code} saved`;
      return `${b.code} saved. ${plural(hit.length, "batch", "batches")} made from it can't be loaded now: ${hit.map((x) => `${x.code}${x.flight ? ` (${x.flight})` : ""}`).join(", ")}. Check them before they go to the aircraft.`;
    });
    if (ok) close();
  };
  return (
    <section className="card">
      <div className="card-head">
        <h2>
          {lot ? "Allergens and halal of" : "Special meal of"} <span className="code">{b.code}</span> {b.name}
        </h2>
        <button className="btn btn-quiet btn-sm" onClick={close}>
          Cancel
        </button>
      </div>
      <div className="batch-form">
        {lot ? (
          <>
            <TagPicker label="Contains" value={contains} onChange={(x) => (setContains(x), setMay(may.filter((t) => !x.includes(t))))} />
            <TagPicker label="May contain (traces)" allergensOnly value={may} onChange={(x) => setMay(x.filter((t) => !contains.includes(t)))} />
            <HalalPicker value={halal} onChange={setHalal} />
            {(b.used_in ?? []).length > 0 && <p className="field-hint bf-wide">Already used in {b.used_in.join(", ")}: the change reaches every batch made from it.</p>}
          </>
        ) : (
          <MealCodePicker value={code} onChange={setCode} />
        )}
        <div className="bf-wide bf-submit">
          <button className="btn btn-primary" onClick={save}>
            Save
          </button>
        </div>
      </div>
    </section>
  );
}

// Delete a batch registered by mistake (the API refuses one that went into another batch)
function DeleteBatch({ b, run, auth }) {
  const used = b.used_in ?? [];
  return (
    <button
      className="btn btn-quiet btn-sm tone-bad"
      title={used.length ? `Went into ${used.join(", ")}: close it instead` : "Delete a batch registered by mistake"}
      onClick={() => {
        if (used.length) return run(() => Promise.reject(new Error(`${b.code} can't be deleted: it went into ${used.join(", ")}. Delete ${used.length === 1 ? "that" : "those"} first, or close ${b.code} instead.`)));
        if (window.confirm(`Delete ${b.code} · ${b.name}?\n\nThis removes it for good, with its scans and links. Use it only for a batch added by mistake; otherwise close it.`))
          run(() => auth.call(`/api/batches/${enc(b.code)}`, { method: "DELETE" }), `${b.code} deleted`);
      }}
    >
      <Trash2 size={14} /> Delete
    </button>
  );
}

function ManageUnits({ auth, data, tick, run, print, patch }) {
  const units = useAdminList(auth, "/api/containers?include_inactive=true", tick);
  const activeUnits = (units.rows ?? []).filter((u) => u.active);
  const outCount = (units.rows ?? []).length - activeUnits.length;
  const unitCols = [
    { key: "code", label: "Code", render: (u) => <span className="code">{u.code}</span>, sort: (u) => u.code },
    { key: "name", label: "Name", render: (u) => u.name, sort: (u) => u.name },
    { key: "kind", label: "Type", render: (u) => kindLabel(u.kind), sort: (u) => u.kind },
    { key: "device", label: "Sensor", render: (u) => u.device ?? <span className="muted">none</span> },
    {
      key: "act",
      label: "",
      render: (u) => (
        <span className="row-gap">
          <button className="btn btn-quiet btn-sm" onClick={() => print([unitLabel(u)])}>
            <QrCode size={14} /> Label
          </button>
          <button
            className="btn btn-quiet btn-sm"
            onClick={() => {
              const d = window.prompt(`Sensor device ID for ${u.name} (as in Sensor readings; empty = none)`, u.device ?? "");
              if (d === null) return;
              if (deviceError(d)) return run(() => Promise.reject(new Error(`Sensor device ID "${d.trim()}": ${deviceError(d)}`)));
              patch(`/api/containers/${enc(u.code)}`, { device: d.trim() }, `Sensor of ${u.name} updated`);
            }}
          >
            Sensor
          </button>
          <button className="btn btn-quiet btn-sm" onClick={() => patch(`/api/containers/${enc(u.code)}`, { active: false }, `${u.name} taken out of service. It is in the Closed tab now.`)}>
            <Archive size={14} /> Out of service
          </button>
          <DeleteUnit u={u} run={run} auth={auth} />
        </span>
      ),
    },
  ];
  return (
    <section className="card">
      <div className="card-head">
        <h2>Units in service</h2>
        <button className="btn btn-secondary btn-sm" disabled={!activeUnits.length} onClick={() => print(activeUnits.map(unitLabel))}>
          <Printer size={16} /> Print all labels
        </button>
      </div>
      <AddForm
        fields={[
          { k: "code", label: "Code (on the label)", placeholder: "T-07", code: true, max: 40, check: (x) => codeError(x, (units.rows ?? []).some((u) => u.code === cleanCode(x))) },
          { k: "name", label: "Name", placeholder: "Truck T-07", max: 80, check: (x) => textError(x, { max: 80, label: "Name" }) },
          { k: "kind", label: "Type", options: UNIT_KINDS, initial: "truck" },
          { k: "device", label: "Sensor device ID (optional)", placeholder: "C05", list: data.devices.map((d) => d.device), optional: true, max: 100, check: deviceError },
        ]}
        submit={(v) => run(() => auth.call("/api/containers", { method: "POST", body: { ...v, device: v.device || null } }), `Unit ${cleanCode(v.code)} added`)}
        button="Add unit"
      />
      {units.error && <p className="notice notice-critical">{units.error}</p>}
      <DataTable label="Units" columns={unitCols} rows={activeUnits} rowKey={(u) => u.code} keyboard={false} empty="No units in service." />
      {outCount > 0 && <p className="muted small">{plural(outCount, "unit")} out of service: see the Closed tab.</p>}
    </section>
  );
}

function DeleteUnit({ u, run, auth }) {
  return (
    <button
      className="btn btn-quiet btn-sm tone-bad"
      title="Delete a unit added by mistake"
      onClick={() => {
        if (window.confirm(`Delete ${u.code} · ${u.name}?\n\nOnly a unit nothing was ever scanned into can be deleted. Otherwise take it out of service.`))
          run(() => auth.call(`/api/containers/${enc(u.code)}`, { method: "DELETE" }), `${u.code} deleted`);
      }}
    >
      <Trash2 size={14} /> Delete
    </button>
  );
}

// Closed batches and units taken out of service in the last 30 days, by type
const CLOSED_KINDS = [...STAGES.map((s) => [s.key, STAGE_TAB[s.key]]), ["units", "Units"]];

function ManageClosed({ auth, data, tick, run, patch }) {
  const [kind, setKind] = useState("ingredient");
  const units = useAdminList(auth, "/api/containers?include_inactive=true", tick);
  const now = Date.now() / 1000;
  // Closed before the backend recorded when: no date, still listed
  const recent = (x) => !x.active && (!x.closed_at || now - tsOf(x.closed_at) <= MONTH);
  const closedBatches = data.allBatches.filter(recent);
  const closedUnits = (units.rows ?? []).filter(recent);
  const older = data.allBatches.filter((b) => !b.active).length - closedBatches.length + (units.rows ?? []).filter((u) => !u.active).length - closedUnits.length;
  const count = (k) => (k === "units" ? closedUnits.length : closedBatches.filter((b) => b.stage === k).length);
  const isUnits = kind === "units";

  const when = { key: "closed", label: isUnits ? "Out of service since" : "Closed", render: (x) => (x.closed_at ? <span title={fmtDateTime(tsOf(x.closed_at))}>{fmtDateTime(tsOf(x.closed_at))} <span className="muted small">· {fmtAgo(tsOf(x.closed_at), now)}</span></span> : <span className="muted">–</span>), sort: (x) => x.closed_at ?? "" };
  const by = { key: "by", label: "By", render: (x) => x.closed_by ?? <span className="muted">–</span>, sort: (x) => x.closed_by ?? "" };
  const batchCols = [
    { key: "code", label: "Code", render: (b) => <a className="code code-link" href={historyHref(b.code)} title="Trace this batch">{b.code}</a>, sort: (b) => b.code },
    { key: "name", label: "Name", render: (b) => b.name, sort: (b) => b.name },
    { key: "qty", label: "Quantity", align: "right", render: (b) => fmtQty(b) || "–", sort: (b) => b.quantity },
    kind === "ingredient"
      ? { key: "sup", label: "Supplier", render: (b) => b.supplier ?? "–" }
      : kind === "meal"
        ? { key: "flight", label: "Flight", render: (b) => (b.dispatched_at ? <span>{b.flight} <span className="pill pill-ok">dispatched</span></span> : (b.flight ?? "–")) }
        : { key: "into", label: "Went into", render: (b) => (b.used_in ?? []).join(", ") || "–" },
    when,
    by,
    {
      key: "act",
      label: "",
      render: (b) => (
        <span className="row-gap">
          <button className="btn btn-quiet btn-sm" onClick={() => patch(`/api/batches/${enc(b.code)}`, { active: true }, `${b.code} reopened. It is back in Batches.`)}>
            <ArchiveRestore size={14} /> Reopen
          </button>
          <DeleteBatch b={b} run={run} auth={auth} />
        </span>
      ),
    },
  ];
  const unitCols = [
    { key: "code", label: "Code", render: (u) => <span className="code">{u.code}</span>, sort: (u) => u.code },
    { key: "name", label: "Name", render: (u) => u.name, sort: (u) => u.name },
    { key: "kind", label: "Type", render: (u) => kindLabel(u.kind), sort: (u) => u.kind },
    when,
    by,
    {
      key: "act",
      label: "",
      render: (u) => (
        <span className="row-gap">
          <button className="btn btn-quiet btn-sm" onClick={() => patch(`/api/containers/${enc(u.code)}`, { active: true }, `${u.name} is back in service`)}>
            <ArchiveRestore size={14} /> Back in service
          </button>
          <DeleteUnit u={u} run={run} auth={auth} />
        </span>
      ),
    },
  ];

  return (
    <section className="card">
      <div className="card-head">
        <h2>Closed in the last 30 days</h2>
      </div>
      <Segmented label="Type" options={CLOSED_KINDS.map(([k, l]) => [k, `${l} (${count(k)})`])} value={kind} onChange={setKind} />
      {units.error && <p className="notice notice-critical">{units.error}</p>}
      <DataTable
        key={kind}
        label={`Closed ${isUnits ? "units" : stageOf(kind).plural.toLowerCase()}`}
        columns={isUnits ? unitCols : batchCols}
        rows={isUnits ? closedUnits : closedBatches.filter((b) => b.stage === kind)}
        rowKey={(x) => x.code}
        keyboard={false}
        defaultSort={{ key: "closed", dir: "desc" }}
        empty={isUnits ? "No unit was taken out of service in the last 30 days." : `No ${stageOf(kind).plural.toLowerCase()} closed in the last 30 days.`}
      />
      <p className="muted small">
        Closed batches can still be traced (Trace tab) and can't be scanned into units or used as inputs until reopened.
        {older > 0 ? ` ${plural(older, "item")} closed more than 30 days ago ${older === 1 ? "is" : "are"} kept but not listed.` : ""}
      </p>
    </section>
  );
}

function ManageAccounts({ auth, tick, run, patch }) {
  const users = useAdminList(auth, "/api/users", tick);
  const userCols = [
    { key: "username", label: "Username", render: (u) => <span className="code">{u.username}</span>, sort: (u) => u.username },
    { key: "name", label: "Name", render: (u) => u.name, sort: (u) => u.name },
    { key: "role", label: "Role", render: (u) => (u.role === "admin" ? "Admin" : "Data logger"), sort: (u) => u.role },
    {
      key: "act",
      label: "",
      render: (u) =>
        u.username === auth.user.username ? (
          <span className="muted small">you</span>
        ) : (
          <span className="row-gap">
            <button
              className="btn btn-quiet btn-sm"
              onClick={() => {
                const pw = window.prompt(`New password for ${u.name} (8+ characters)`);
                if (!pw) return;
                if (passwordError(pw)) return run(() => Promise.reject(new Error(`Password not changed: ${passwordError(pw)}`)));
                patch(`/api/users/${encodeURIComponent(u.username)}`, { password: pw }, `Password of ${u.name} changed; they are signed out`);
              }}
            >
              Reset password
            </button>
            <button className="btn btn-quiet btn-sm" onClick={() => patch(`/api/users/${encodeURIComponent(u.username)}`, { active: !u.active }, `${u.name} ${u.active ? "disabled" : "enabled"}`)}>
              {u.active ? "Disable" : "Enable"}
            </button>
          </span>
        ),
    },
  ];
  return (
    <section className="card">
      <h2>Accounts</h2>
      <AddForm
        fields={[
          { k: "username", label: "Username", placeholder: "ali", max: 40, check: (x) => (usernameError(x) ? `Username: ${usernameError(x)}` : (users.rows ?? []).some((u) => u.username === x.trim().toLowerCase()) ? `${x.trim().toLowerCase()} exists already` : null) },
          { k: "name", label: "Name", placeholder: "Ali Hassan", max: 80, check: (x) => textError(x, { max: 80, label: "Name" }) },
          { k: "role", label: "Role", options: [["logger", "Data logger"], ["admin", "Admin"]], initial: "logger" },
          { k: "password", label: "Password (8+)", type: "password", max: 200, check: passwordError },
        ]}
        submit={(v) => run(() => auth.call("/api/users", { method: "POST", body: { ...v, username: v.username.trim().toLowerCase() } }), `Account ${v.username} added`)}
        button="Add account"
      />
      {users.error && <p className="notice notice-critical">{users.error}</p>}
      <DataTable label="Accounts" columns={userCols} rows={users.rows ?? []} rowKey={(u) => u.username} rowClass={(r) => (r.active ? "" : "row-off")} keyboard={false} empty="No accounts." />
    </section>
  );
}

// One-line form: a few inputs and an Add button. Clears itself when the add worked.
function AddForm({ fields, submit, button }) {
  const blank = () => Object.fromEntries(fields.map((f) => [f.k, f.initial ?? ""]));
  const [v, setV] = useState(blank);
  const [busy, setBusy] = useState(false);
  // f.check(value) -> message or null; shown once something is typed
  const errs = Object.fromEntries(fields.map((f) => [f.k, String(v[f.k]).trim() ? (f.check?.(v[f.k]) ?? null) : null]));
  const missing = fields.some((f) => !f.optional && !String(v[f.k]).trim()) || Object.values(errs).some(Boolean);
  return (
    <form
      className="add-form"
      noValidate
      onSubmit={async (e) => {
        e.preventDefault();
        setBusy(true);
        if (await submit(v)) setV(blank());
        setBusy(false);
      }}
    >
      {fields.map((f) => (
        <label key={f.k} className="field">
          <span className="field-label">{f.label}</span>
          {f.options ? (
            <select value={v[f.k]} onChange={(e) => setV({ ...v, [f.k]: e.target.value })}>
              {f.options.map(([o, l]) => (
                <option key={o} value={o}>
                  {l}
                </option>
              ))}
            </select>
          ) : (
            <>
              <input
                type={f.type ?? "text"}
                value={v[f.k]}
                placeholder={f.placeholder}
                onChange={(e) => setV({ ...v, [f.k]: f.code ? e.target.value.toUpperCase() : e.target.value })}
                list={f.list ? `dl-${f.k}` : undefined}
                autoComplete={f.type === "password" ? "new-password" : "off"}
                maxLength={f.max}
                aria-invalid={Boolean(errs[f.k])}
              />
              {errs[f.k] && <span className="field-hint tone-bad">{errs[f.k]}</span>}
              {f.list && (
                <datalist id={`dl-${f.k}`}>
                  {f.list.map((x) => (
                    <option key={x} value={x} />
                  ))}
                </datalist>
              )}
            </>
          )}
        </label>
      ))}
      <button className="btn btn-primary" disabled={busy || missing}>
        {button}
      </button>
    </form>
  );
}
