import { useEffect, useState } from "react";
import { ArrowRight, Printer, QrCode, Smartphone } from "lucide-react";
import { useLiveSpec } from "../lib/backend.js";
import { fmtAgo, fmtDateTime, fmtNum, fmtTime, plural } from "../lib/format.js";
import { setParams } from "../lib/router.js";
import { batchLabel, printLabels, unitLabel } from "../lib/labels.js";
import { UNIT_KINDS, cleanCode, contents, isCode, kindLabel, tsOf, useSession, useTracking } from "../lib/tracking.js";
import DataTable from "../components/DataTable.jsx";
import SignIn from "../components/SignIn.jsx";
import { Segmented, Skeleton } from "../components/UI.jsx";

const VIEWS = [
  ["contents", "In each unit"],
  ["moves", "Latest scans"],
  ["manage", "Manage"],
];
const scanUrl = () => `${location.origin}${location.pathname}#/scan`;

// Live batch tracking from the backend: what data loggers scanned into which unit
export default function Tracking({ ctx }) {
  const { route } = ctx;
  const v = VIEWS.some(([k]) => k === route.params.v) ? route.params.v : "contents";
  const data = useTracking(true, 5000);

  return (
    <div className="page">
      <div className="page-head">
        <div>
          <h1>Batch tracking</h1>
          <p className="muted">Which batch is in which truck, trolley or fridge, as scanned by the data loggers. Live from the backend, refreshed every 5 s.</p>
        </div>
        <a className="btn btn-secondary" href="#/scan" target="_blank" rel="noopener">
          <Smartphone size={18} /> Open the scanner
        </a>
      </div>
      <Segmented label="View" options={VIEWS} value={v} onChange={(k) => setParams(route, { v: k === "contents" ? null : k })} />
      {v === "manage" ? <Manage data={data} /> : data.status === "checking" ? <Skeleton tiles={4} rows={4} /> : data.status === "offline" && !data.at ? <Offline data={data} /> : v === "moves" ? <Moves data={data} /> : <Contents data={data} />}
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

function Contents({ data }) {
  const [liveSpec] = useLiveSpec();
  const { units, loose } = contents(data);
  const inUnits = units.reduce((n, u) => n + u.batches.length, 0);
  const lastScan = data.moves[0];
  const now = Date.now() / 1000;

  if (!data.units.length && !data.batches.length)
    return (
      <p className="notice">
        Nothing registered yet. An admin adds the units and batches under <strong>Manage</strong> and prints their QR labels; data loggers then scan them with the scanner page on their phone.
      </p>
    );

  return (
    <>
      {data.status === "offline" && <Offline data={data} />}
      <section className="stats-row" aria-label="Summary">
        <div className="stat">
          <span className="stat-label">Units</span>
          <span className="stat-value">{units.length}</span>
        </div>
        <div className="stat">
          <span className="stat-label">Batches in a unit</span>
          <span className="stat-value">{inUnits}</span>
        </div>
        <div className={`stat ${loose.length ? "stat-warn" : ""}`}>
          <span className="stat-label">Not in any unit</span>
          <span className="stat-value">{loose.length}</span>
        </div>
        <div className="stat">
          <span className="stat-label">Last scan{lastScan ? ` · ${lastScan.assigned_by}` : ""}</span>
          <span className="stat-value">{lastScan ? fmtAgo(tsOf(lastScan.assigned_at), now) : "–"}</span>
        </div>
      </section>

      <div className="unit-grid">
        {units.map((u) => (
          <UnitCard key={u.code} u={u} spec={liveSpec} now={now} />
        ))}
      </div>

      {loose.length > 0 && (
        <section className="card">
          <h2>Not in any unit</h2>
          <p className="muted small">Registered but not scanned into a unit yet, or taken out.</p>
          <ul className="unit-batches">
            {loose.map((b) => (
              <BatchLine key={b.code} b={b} />
            ))}
          </ul>
        </section>
      )}
    </>
  );
}

export function UnitCard({ u, spec, now, compact }) {
  const t = u.sensor?.temperature;
  const bad = Number.isFinite(t) && spec && (t > spec.usl || t < spec.lsl);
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
        {u.sensor ? (
          <span className={`unit-temp ${bad ? "tone-bad" : ""}`} title={`Sensor ${u.device}, ${fmtDateTime(tsOf(u.sensor.last_seen))}`}>
            {fmtNum(t, 1, " °C")} <span className="muted small">{fmtAgo(tsOf(u.sensor.last_seen), now)}</span>
          </span>
        ) : (
          <span className="muted small">{u.device ? `sensor ${u.device}: no data` : "no sensor"}</span>
        )}
      </div>
      <p className="unit-sum">{u.batches.length ? `${plural(u.batches.length, "batch", "batches")}${u.meals ? ` · ${u.meals} meals` : ""}` : <span className="muted">Empty</span>}</p>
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
        <span className="code">{b.code}</span> {b.meal}
        {b.quantity ? <span className="muted"> · {b.quantity}</span> : null}
        {b.flight ? <span className="muted"> · {b.flight}</span> : null}
      </span>
      {b.assigned_at && (
        <span className="muted small">
          {b.container ? "in" : "out"} since {fmtTime(tsOf(b.assigned_at))} · {b.assigned_by}
        </span>
      )}
    </li>
  );
}

function Moves({ data }) {
  const names = Object.fromEntries(data.units.map((u) => [u.code, u.name]));
  const name = (c) => (c ? (names[c] ?? c) : "–");
  const columns = [
    { key: "at", label: "Time", render: (m) => fmtDateTime(tsOf(m.assigned_at)), sort: (m) => m.assigned_at },
    { key: "batch", label: "Batch", render: (m) => <span className="code">{m.batch}</span>, sort: (m) => m.batch },
    { key: "meal", label: "Meal", render: (m) => m.meal },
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
      <DataTable label="Latest scans" columns={columns} rows={data.moves} rowKey={(m) => m.id} keyboard={false} defaultSort={{ key: "at", dir: "desc" }} empty="No scans yet." />
      <p className="muted small padded">The 30 latest scans.</p>
    </section>
  );
}

// ---------- Manage (admins) ----------

function Manage({ data }) {
  const auth = useSession();
  if (!auth.user) return <SignIn login={auth.login} title="Sign in as an admin" note="Admins register units and batches, print QR labels and manage the data logger accounts." />;
  if (auth.user.role !== "admin")
    return (
      <p className="notice notice-warning">
        Signed in as {auth.user.name}, a data logger. Only admins can manage the lists.{" "}
        <button className="btn btn-quiet btn-sm" onClick={auth.logout}>
          Sign out
        </button>
      </p>
    );
  return <AdminPanel auth={auth} data={data} />;
}

function useAdminList(auth, path, tick) {
  const [rows, setRows] = useState(null);
  const [error, setError] = useState(null);
  useEffect(() => {
    auth.call(path).then(setRows, (e) => setError(e.message));
  }, [path, tick]); // eslint-disable-line react-hooks/exhaustive-deps
  return { rows, error };
}

function AdminPanel({ auth, data }) {
  const [tick, setTick] = useState(0);
  const [msg, setMsg] = useState(null);
  const refresh = () => {
    setTick((t) => t + 1);
    data.refresh();
  };
  const units = useAdminList(auth, "/api/containers?include_inactive=true", tick);
  const batches = useAdminList(auth, "/api/batches?include_inactive=true", tick);
  const users = useAdminList(auth, "/api/users", tick);

  // Run a change, show the result, reload the lists
  const run = async (fn, ok) => {
    try {
      await fn();
      setMsg({ tone: "ok", text: ok });
      refresh();
      return true;
    } catch (e) {
      setMsg({ tone: "critical", text: e.message });
      return false;
    }
  };
  const print = (items) => printLabels(items).catch((e) => setMsg({ tone: "critical", text: e.message }));
  const patch = (path, body, ok) => run(() => auth.call(path, { method: "PATCH", body }), ok);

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
              if (d !== null) patch(`/api/containers/${encodeURIComponent(u.code)}`, { device: d.trim() }, `Sensor of ${u.name} updated`);
            }}
          >
            Sensor
          </button>
          <button className="btn btn-quiet btn-sm" onClick={() => patch(`/api/containers/${encodeURIComponent(u.code)}`, { active: !u.active }, `${u.name} ${u.active ? "taken out of service" : "back in service"}`)}>
            {u.active ? "Out of service" : "Back in service"}
          </button>
        </span>
      ),
    },
  ];
  const batchCols = [
    { key: "code", label: "Code", render: (b) => <span className="code">{b.code}</span>, sort: (b) => b.code },
    { key: "meal", label: "Meal", render: (b) => b.meal, sort: (b) => b.meal },
    { key: "qty", label: "Meals", align: "right", render: (b) => b.quantity ?? "–", sort: (b) => b.quantity },
    { key: "flight", label: "Flight", render: (b) => b.flight ?? "–" },
    { key: "expires", label: "Expires", render: (b) => (b.expires_at ? fmtDateTime(tsOf(b.expires_at)) : "–"), sort: (b) => b.expires_at },
    { key: "where", label: "In", render: (b) => b.container ?? <span className="muted">no unit</span> },
    {
      key: "act",
      label: "",
      render: (b) => (
        <span className="row-gap">
          <button className="btn btn-quiet btn-sm" onClick={() => print([batchLabel(b)])}>
            <QrCode size={14} /> Label
          </button>
          <button className="btn btn-quiet btn-sm" onClick={() => patch(`/api/batches/${encodeURIComponent(b.code)}`, { active: !b.active }, `Batch ${b.code} ${b.active ? "closed" : "reopened"}`)}>
            {b.active ? "Close" : "Reopen"}
          </button>
        </span>
      ),
    },
  ];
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
                if (pw) patch(`/api/users/${encodeURIComponent(u.username)}`, { password: pw }, `Password of ${u.name} changed; they are signed out`);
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
  const rowClass = (r) => (r.active ? "" : "row-off");
  const activeUnits = (units.rows ?? []).filter((u) => u.active);
  const openBatches = (batches.rows ?? []).filter((b) => b.active);

  return (
    <>
      <p className="muted small">
        Signed in as {auth.user.name} (admin).{" "}
        <button className="btn btn-quiet btn-sm" onClick={auth.logout}>
          Sign out
        </button>{" "}
        Scanner address for the data loggers: <span className="code">{scanUrl()}</span>
      </p>
      {msg && (
        <p className={`notice notice-${msg.tone}`} role={msg.tone === "critical" ? "alert" : "status"}>
          {msg.text}
        </p>
      )}

      <section className="card">
        <div className="card-head">
          <h2>Units</h2>
          <button className="btn btn-secondary btn-sm" disabled={!activeUnits.length} onClick={() => print(activeUnits.map(unitLabel))}>
            <Printer size={16} /> Print all labels
          </button>
        </div>
        <AddForm
          fields={[
            { k: "code", label: "Code (on the label)", placeholder: "T-07", code: true },
            { k: "name", label: "Name", placeholder: "Truck T-07" },
            { k: "kind", label: "Type", options: UNIT_KINDS, initial: "truck" },
            { k: "device", label: "Sensor device ID (optional)", placeholder: "C05", list: data.devices.map((d) => d.device), optional: true },
          ]}
          submit={(v) => run(() => auth.call("/api/containers", { method: "POST", body: { ...v, device: v.device || null } }), `Unit ${cleanCode(v.code)} added`)}
          button="Add unit"
        />
        {units.error && <p className="notice notice-critical">{units.error}</p>}
        <DataTable label="Units" columns={unitCols} rows={units.rows ?? []} rowKey={(u) => u.code} rowClass={rowClass} keyboard={false} empty="No units yet." />
      </section>

      <section className="card">
        <div className="card-head">
          <h2>Batches</h2>
          <button className="btn btn-secondary btn-sm" disabled={!openBatches.length} onClick={() => print(openBatches.map(batchLabel))}>
            <Printer size={16} /> Print all labels
          </button>
        </div>
        <AddForm
          fields={[
            { k: "code", label: "Code (on the label)", placeholder: "B-1042", code: true },
            { k: "meal", label: "Meal", placeholder: "Chicken biryani" },
            { k: "quantity", label: "Meals", placeholder: "120", type: "number", optional: true },
            { k: "flight", label: "Flight", placeholder: "EK 202", optional: true },
            { k: "expires_at", label: "Expires", type: "expiry", optional: true },
          ]}
          submit={(v) =>
            run(
              () =>
                auth.call("/api/batches", {
                  method: "POST",
                  body: { code: v.code, meal: v.meal, quantity: v.quantity ? Number(v.quantity) : null, flight: v.flight || null, expires_at: v.expires_at ? new Date(v.expires_at).toISOString() : null },
                }),
              `Batch ${cleanCode(v.code)} added`,
            )
          }
          button="Add batch"
        />
        {batches.error && <p className="notice notice-critical">{batches.error}</p>}
        <DataTable label="Batches" columns={batchCols} rows={batches.rows ?? []} rowKey={(b) => b.code} rowClass={rowClass} keyboard={false} empty="No batches yet." />
      </section>

      <section className="card">
        <h2>Accounts</h2>
        <AddForm
          fields={[
            { k: "username", label: "Username", placeholder: "ali" },
            { k: "name", label: "Name", placeholder: "Ali Hassan" },
            { k: "role", label: "Role", options: [["logger", "Data logger"], ["admin", "Admin"]], initial: "logger" },
            { k: "password", label: "Password (8+)", type: "password" },
          ]}
          submit={(v) => run(() => auth.call("/api/users", { method: "POST", body: { ...v, username: v.username.trim().toLowerCase() } }), `Account ${v.username} added`)}
          button="Add account"
        />
        {users.error && <p className="notice notice-critical">{users.error}</p>}
        <DataTable label="Accounts" columns={userCols} rows={users.rows ?? []} rowKey={(u) => u.username} rowClass={rowClass} keyboard={false} empty="No accounts." />
      </section>
    </>
  );
}

// One-line form: a few inputs and an Add button. Clears itself when the add worked.
function AddForm({ fields, submit, button }) {
  const blank = () => Object.fromEntries(fields.map((f) => [f.k, f.initial ?? ""]));
  const [v, setV] = useState(blank);
  const [busy, setBusy] = useState(false);
  const missing = fields.some((f) => !f.optional && !String(v[f.k]).trim()) || fields.some((f) => f.code && !isCode(v[f.k])) || fields.some((f) => f.type === "expiry" && v[f.k] === BAD);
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
      {fields.map((f) =>
        f.type === "expiry" ? (
          <ExpiryInput key={f.k} label={f.label} value={v[f.k]} onChange={(x) => setV((old) => ({ ...old, [f.k]: x }))} />
        ) : (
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
                min={f.type === "number" ? 1 : undefined}
              />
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
        ),
      )}
      <button className="btn btn-primary" disabled={busy || missing}>
        {button}
      </button>
    </form>
  );
}

// Expiry: quick "+4 h" style buttons, or a date and an optional time (23:59 if left empty).
// Value: "YYYY-MM-DDTHH:MM" in local time, "" for none, BAD while the date is incomplete.
const BAD = "invalid";
const pad = (n) => String(n).padStart(2, "0");
const localDate = (d) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
const localTime = (d) => `${pad(d.getHours())}:${pad(d.getMinutes())}`;
const QUICK = [4, 6, 12, 24];

function ExpiryInput({ label, value, onChange }) {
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
