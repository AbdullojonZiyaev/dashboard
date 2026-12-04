import { useEffect, useState } from "react";
import { ChevronDown, ChevronRight } from "lucide-react";
import { batchesIn } from "../data/meals.js";
import { SEVERITY } from "../lib/describe.js";
import { fmtAgo, fmtDateTime, fmtSpan, plural } from "../lib/format.js";
import { Code, SeverityBadge, StatusBadge, StatusIcon } from "../components/Badges.jsx";
import { EmptyState, SidePanel, Skeleton } from "../components/UI.jsx";
import TempChart, { SERIES } from "../components/TempChart.jsx";
import { BACKEND_SENSOR } from "../lib/backend.js";
import { sensorLabel } from "../lib/alerts.js";
import { fmtQty, useSession } from "../lib/tracking.js";
import SignIn from "../components/SignIn.jsx";

const NO_GROUP = new Set(["temp", "expired", "packing", "door", "expiring"]);
const FIXES = ["Moved the meals", "Closed the door", "Checked the temperature by hand", "Replaced or charged the battery", "Restarted or fixed the unit", "Fixed or replaced the sensor", "Discarded the batch", "Something else"];

// Similar alerts become one row: "Weak signal on 2 units" (DESIGN.md §8)
function group(list) {
  const out = [];
  const byKind = {};
  for (const a of list) {
    if (NO_GROUP.has(a.kind)) out.push({ one: a });
    else (byKind[a.kind] ??= []).push(a);
  }
  for (const items of Object.values(byKind)) {
    if (items.length === 1) out.push({ one: items[0] });
    else out.push({ group: items });
  }
  return out;
}

export default function Alerts({ ctx }) {
  const { now, route } = ctx;
  const [seen, setSeen] = useState(() => new Set(ctx.openAlerts.map((a) => a.id)));
  // Alerts that arrive while the page is still loading (the live ones come a moment later)
  // are shown straight away; only later ones wait behind the "new alerts" pill
  const [openedAt] = useState(() => Date.now());
  useEffect(() => {
    if (Date.now() - openedAt < 5000) setSeen(new Set(ctx.openAlerts.map((a) => a.id)));
  }, [ctx.openAlerts]); // eslint-disable-line react-hooks/exhaustive-deps
  if (!ctx.ready) return <Skeleton rows={6} />;

  const levels = ctx.view.severities;
  const open = ctx.openAlerts.filter((a) => levels[a.severity]);
  // Calm updates: new alerts wait behind a pill instead of making the list jump
  const fresh = open.filter((a) => !seen.has(a.id));
  const visible = seen.size === 0 ? open : open.filter((a) => seen.has(a.id));
  const handled = ctx.handledAlerts;
  const selected = route.params.id ? [...ctx.alerts, ...ctx.resolved].find((a) => a.id === route.params.id) : null;
  const openOne = (a) => ctx.go("alerts", null, { id: a.id });
  const hidden = Object.entries(levels).filter(([, on]) => !on);

  return (
    <div className="page">
      <div className="page-head">
        <div>
          <h1>Alerts</h1>
          <p className="muted">
            {open.length ? `${plural(open.length, "open alert")}, most urgent first.` : "No open alerts."}
            {hidden.length > 0 && ` Hiding ${hidden.map(([k]) => SEVERITY[k].label).join(", ")} (change in Settings).`}
          </p>
        </div>
      </div>

      {fresh.length > 0 && seen.size > 0 && (
        <button className="new-pill" onClick={() => setSeen(new Set(open.map((a) => a.id)))}>
          {plural(fresh.length, "new alert")} · Show
        </button>
      )}

      {open.length === 0 && <EmptyState>Nothing needs attention right now. That's good news.</EmptyState>}

      {["critical", "warning", "info"]
        .filter((sev) => levels[sev])
        .map((sev) => {
          const items = visible.filter((a) => a.severity === sev);
          if (!items.length) return null;
          return (
            <section key={sev} className="alert-section">
              <h2 className={`sec-title sec-${sev}`}>
                <StatusIcon status={sev} /> {SEVERITY[sev].label} <span className="count">{items.length}</span>
                <span className="muted small sec-meaning">{SEVERITY[sev].meaning}</span>
              </h2>
              <ul className="alert-list">
                {group(items).map((g) => (g.one ? <AlertRow key={g.one.id} a={g.one} now={now} onOpen={openOne} active={selected?.id === g.one.id} /> : <GroupRow key={g.group[0].kind} items={g.group} now={now} onOpen={openOne} />))}
              </ul>
            </section>
          );
        })}

      {handled.length > 0 && (
        <details className="alert-section folded">
          <summary>
            <ChevronRight size={16} className="fold-icon" /> Handled <span className="count">{handled.length}</span>
            <span className="muted small"> still active, but someone has dealt with them</span>
          </summary>
          <ul className="alert-list">
            {handled.map((a) => (
              <AlertRow key={a.id} a={a} now={now} onOpen={openOne} note={handledNote(ctx.handled[a.id], clock(a, now))} />
            ))}
          </ul>
        </details>
      )}
      {ctx.resolved.length > 0 && (
        <details className="alert-section folded">
          <summary>
            <ChevronRight size={16} className="fold-icon" /> Resolved <span className="count">{ctx.resolved.length}</span>
            <span className="muted small"> ended: live sensors in the last 7 days, simulated ones while the dashboard was open</span>
          </summary>
          <ul className="alert-list">
            {ctx.resolved.map((a) => (
              <AlertRow
                key={`${a.id}${a.endedAt}`}
                a={a}
                now={now}
                onOpen={openOne}
                note={`Ended ${fmtAgo(a.endedAt, clock(a, now))}${ctx.handled[a.id] ? ` · fixed by ${ctx.handled[a.id].by}` : a.live ? " · nothing recorded yet" : ""}`}
                resolved
              />
            ))}
          </ul>
        </details>
      )}

      <SidePanel open={!!selected} onClose={() => ctx.go("alerts")} width={720} title={selected ? <AlertTitle a={selected} /> : ""} label="Alert details">
        {selected && <AlertDetail key={selected.id} a={selected} ctx={ctx} />}
      </SidePanel>
    </div>
  );
}

function AlertTitle({ a }) {
  return (
    <div className="alert-title">
      <SeverityBadge severity={a.severity} />
      <h2>{a.sentence}</h2>
    </div>
  );
}

// Live (backend) alerts run on the real clock, the simulated ones on the simulation's
const clock = (a, now) => (a.live ? Date.now() / 1000 : now);
const handledNote = (h, now) => `Handled ${fmtAgo(h.at, now)}${h.by ? ` by ${h.by}` : ""}: ${h.note}`;

function AlertRow({ a, now: simNow, onOpen, active, note, resolved }) {
  const now = clock(a, simNow);
  return (
    <li>
      <button className={`alert-row alert-${resolved ? "resolved" : a.severity} ${active ? "active" : ""}`} onClick={() => onOpen(a)}>
        <StatusIcon status={resolved ? "ok" : a.severity} size={20} />
        <span className="alert-main">
          <span className="alert-sentence">{a.sentence}</span>
          <span className="alert-meta muted small">
            {a.live && <span className="live-tag">live</span>}
            {a.place}
            {a.since && (
              <>
                {" · "}
                <span title={fmtDateTime(a.since)}>started {fmtAgo(a.since, now)}</span>
              </>
            )}
            {note && <> · {note}</>}
          </span>
        </span>
        <ChevronRight size={18} className="muted" />
      </button>
    </li>
  );
}

function GroupRow({ items, now, onOpen }) {
  const [open, setOpen] = useState(false);
  const a = items[0];
  const units = [...new Set(items.map((x) => x.place))];
  return (
    <li className="group">
      <button className={`alert-row alert-${a.severity}`} onClick={() => setOpen((o) => !o)} aria-expanded={open}>
        <StatusIcon status={a.severity} size={20} />
        <span className="alert-main">
          <span className="alert-sentence">
            {a.title} on {plural(units.length, "unit")}
          </span>
          <span className="alert-meta muted small">{units.join(", ")}</span>
        </span>
        <ChevronDown size={18} className={`muted fold ${open ? "is-open" : ""}`} />
      </button>
      {open && (
        <ul className="alert-list nested">
          {items.map((x) => (
            <AlertRow key={x.id} a={x} now={now} onOpen={onOpen} />
          ))}
        </ul>
      )}
    </li>
  );
}

// What happened, a small chart, affected meals and the next steps (DESIGN.md §5.3)
function AlertDetail({ a, ctx }) {
  const { devices, picture } = ctx;
  const now = clock(a, ctx.now);
  const [fixing, setFixing] = useState(false);
  const [fix, setFix] = useState(FIXES[0]);
  const [note, setNote] = useState("");
  const d = a.deviceId ? devices[a.deviceId] : null;
  const from = now - 3600;
  const affected = a.batchCodes ? a.batchCodes.map((c) => picture.states[c]).filter(Boolean) : a.batchCode ? [picture.states[a.batchCode]].filter(Boolean) : d ? batchesIn(picture.list, d.id) : [];
  const handled = ctx.handled[a.id];
  // Live alerts: what was done is recorded in the backend with the person's name, also after it ended
  const auth = useSession();
  const [saving, setSaving] = useState(false);
  const [saveError, setSaveError] = useState(null);
  const active = a.live ? !a.endedAt : ctx.alerts.some((x) => x.id === a.id);
  const canFix = a.live || active;
  const saveLive = async (method, body) => {
    setSaving(true);
    setSaveError(null);
    try {
      await auth.call(`/api/alerts/${a.alertId}/handled`, { method, body });
      await ctx.refreshLive();
      setFixing(false);
      ctx.toast({ text: method === "POST" ? "Marked as fixed, for everyone, with your name." : "Undone." });
    } catch (e) {
      setSaveError(e.message);
    } finally {
      setSaving(false);
    }
  };
  const mayUndo = !a.live || (auth.user && (auth.user.role === "admin" || auth.user.name === handled?.by));
  const sensorIds = d ? Object.keys(d.sensors).filter((id) => !a.sensorId || id === a.sensorId) : [];

  return (
    <div className="alert-detail">
      <section>
        <h3>What happened</h3>
        <p>{a.detail}</p>
        <p className="muted small">
          {a.place}
          {a.since && ` · started ${fmtDateTime(a.since)} (${fmtSpan(now - a.since)} ago)`}
          {!active && (a.endedAt ? ` · ended ${fmtDateTime(a.endedAt)} (lasted ${fmtSpan(a.endedAt - a.since)})` : " · this has ended")}
        </p>
      </section>

      {a.live && a.history?.length > 0 && (
        <section>
          <h3>Last hour</h3>
          <TempChart data={a.history} series={[{ key: `t:${BACKEND_SENSOR}`, name: `Sensor ${a.liveDevice}`, color: SERIES[0] }]} from={now - 3600} to={now} height={200} />
        </section>
      )}

      {a.live && a.liveBatches?.length > 0 && (
        <section>
          <h3>{a.endedAt ? "Batches that were inside" : "Batches inside"}</h3>
          <ul className="inside">
            {a.liveBatches.map((b) => (
              <li key={b.code}>
                <button className="row-link" onClick={() => ctx.go("tracking", null, { v: "history", batch: b.code })}>
                  <span>
                    {b.name}
                    {fmtQty(b) ? ` · ${fmtQty(b)}` : ""}
                  </span>
                  <Code>{b.code}</Code>
                  <span className="muted small">
                    {b.unitName}
                    {b.flight ? ` · ${b.flight}` : ""}
                  </span>
                </button>
              </li>
            ))}
          </ul>
        </section>
      )}

      {d && ["temp", "door", "offline", "heater", "crc"].includes(a.kind) && (
        <section>
          <h3>Last hour</h3>
          <TempChart
            data={d.history.filter((p) => p.ts >= from)}
            series={sensorIds.map((id, i) => ({ key: `t:${id}`, name: sensorLabel(d, id), color: SERIES[i % SERIES.length] }))}
            from={from}
            to={now}
            limits
            height={200}
          />
        </section>
      )}

      {affected.length > 0 && (
        <section>
          <h3>Affected meals</h3>
          <ul className="inside">
            {affected.map((s) => (
              <li key={s.batch.code}>
                <button className="row-link" onClick={() => ctx.go("find", s.batch.code)}>
                  <StatusBadge status={s.status} />
                  <span>
                    {s.batch.meal} · {s.batch.qty} meals
                  </span>
                  <Code>{s.batch.code}</Code>
                  <span className="muted small">{s.batch.flightNo ?? `missed ${s.batch.missedFlight}`}</span>
                </button>
              </li>
            ))}
          </ul>
        </section>
      )}

      {a.steps.length > 0 && (
        <section>
          <h3>What to do</h3>
          <ol className="steps">
            {a.steps.map((s) => (
              <li key={s}>{s}</li>
            ))}
          </ol>
        </section>
      )}

      <section className="detail-actions">
        {handled ? (
          <div className="handled-note">
            <StatusIcon status="ok" /> Marked as fixed {fmtAgo(handled.at, now)}
            {handled.by ? ` by ${handled.by}` : ""}
            {a.live ? ` (${fmtDateTime(handled.at)})` : ""}: {handled.note}
            {mayUndo && (
              <button className="btn btn-quiet btn-sm" disabled={saving} onClick={() => (a.live ? saveLive("DELETE") : ctx.unhandle(a))}>
                Undo
              </button>
            )}
          </div>
        ) : fixing && a.live && !auth.user ? (
          <SignIn login={auth.login} title="Sign in to record what was done" note="It's saved for everyone, with your name." />
        ) : fixing ? (
          <form
            className="fix-form"
            onSubmit={(e) => {
              e.preventDefault();
              if (a.live) return saveLive("POST", { action: fix, note: note.trim() || null });
              ctx.markHandled(a, note.trim() ? `${fix}. ${note.trim()}` : fix);
              setFixing(false);
            }}
          >
            <label className="field">
              <span className="field-label">What was done?</span>
              <select value={fix} onChange={(e) => setFix(e.target.value)}>
                {FIXES.map((f) => (
                  <option key={f}>{f}</option>
                ))}
              </select>
            </label>
            <label className="field">
              <span className="field-label">
                Note <span className="muted">(optional)</span>
              </span>
              <input value={note} maxLength={500} onChange={(e) => setNote(e.target.value)} placeholder="For example: moved to Trolley C-105" />
              <span className="field-hint">{a.live ? `Saved for everyone, as ${auth.user?.name}.` : "Simulated alert: saved in this browser only."}</span>
            </label>
            <div className="row-gap">
              <button className="btn btn-primary" disabled={saving}>
                {saving ? "Saving…" : "Mark as fixed"}
              </button>
              <button type="button" className="btn btn-quiet" onClick={() => setFixing(false)}>
                Cancel
              </button>
            </div>
          </form>
        ) : (
          canFix && (
            <button className="btn btn-primary" onClick={() => setFixing(true)}>
              {active ? "Mark as fixed" : "Record what was done"}
            </button>
          )
        )}
        {a.live && (
          <button className="btn btn-secondary" onClick={() => ctx.go("control", null, { src: "current", unit: a.liveDevice })}>
            Open control chart
          </button>
        )}
        {a.live && a.units?.length > 0 && (
          <button className="btn btn-secondary" onClick={() => ctx.go("tracking")}>
            Open Batch tracking
          </button>
        )}
        {d && (
          <button className="btn btn-secondary" onClick={() => ctx.openUnit(d.id)}>
            Open {a.place}
          </button>
        )}
        {a.flightNo && (
          <button className="btn btn-secondary" onClick={() => ctx.go("flights", null, { f: a.flightNo })}>
            Open {a.flightNo}
          </button>
        )}
        {a.kind === "expiring" && (
          <button className="btn btn-secondary" onClick={() => ctx.go("batches", null, { view: "expiring" })}>
            See the batches
          </button>
        )}
        {saveError && (
          <p className="error" role="alert">
            Not saved: {saveError}
          </p>
        )}
      </section>
    </div>
  );
}
