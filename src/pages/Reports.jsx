import { useState } from "react";
import { Download, FileSpreadsheet, FileText, Route } from "lucide-react";
import { RANGES } from "../components/UnitDetail.jsx";
import { Segmented } from "../components/UI.jsx";
import { useLiveSpec } from "../lib/backend.js";
import { PERIODS, batchFlags, downloadBatchesExcel, downloadBatchesPdf, downloadTraceReport, periodOf, selectBatches } from "../lib/batchReport.js";
import { plural } from "../lib/format.js";
import { setParams } from "../lib/router.js";
import { STAGES, useTracking } from "../lib/tracking.js";

export default function Reports({ ctx }) {
  const { route, busy } = ctx;
  const range = Number(route.params.range) || RANGES[1].s;
  return (
    <div className="page">
      <div className="page-head">
        <div>
          <h1>Reports</h1>
          <p className="muted">Download what the dashboard shows, for audits and handovers.</p>
        </div>
      </div>

      <h2 className="section-title">Ingredient lots, production and meal batches</h2>
      <p className="muted">Live from the tracking backend.</p>
      <BatchReports />

      <h2 className="section-title">Temperatures and units</h2>
      <p className="muted">Simulated example data, as on Home and Alerts.</p>
      <div className="toolbar">
        <span className="muted">Statistics period</span>
        <Segmented label="Statistics period" options={RANGES.map((r) => [r.s, r.label])} value={range} onChange={(v) => setParams(route, { range: v })} />
      </div>
      <div className="two-col">
        <section className="card report-card">
          <FileText size={28} aria-hidden="true" />
          <h2>Food safety report (PDF)</h2>
          <p>A printable summary for the shift: overall status, every unit, open alerts, a temperature chart per unit, door openings, flights and device health.</p>
          <button className="btn btn-primary" onClick={() => ctx.download("report", range)} disabled={!!busy || !ctx.ready}>
            <Download size={18} /> {busy === "report" ? "Preparing…" : "Download report (PDF)"}
          </button>
        </section>
        <section className="card report-card">
          <FileSpreadsheet size={28} aria-hidden="true" />
          <h2>All data (Excel)</h2>
          <p>Every reading the dashboard holds, with sheets for the summary, units, alerts, batches, flights, readings, door events and device health. Filter and sort it in Excel.</p>
          <button className="btn btn-secondary" onClick={() => ctx.download("excel", range)} disabled={!!busy || !ctx.ready}>
            <Download size={18} /> {busy === "excel" ? "Preparing…" : "Export Excel"}
          </button>
        </section>
      </div>
      {ctx.error && (
        <p className="error" role="alert">
          {ctx.error}
        </p>
      )}
    </div>
  );
}

// Reports on the batches from the backend: a list report (PDF / Excel) and a trace report for one batch
function BatchReports() {
  const data = useTracking(true, 30000);
  const [spec] = useLiveSpec();
  const [stages, setStages] = useState(STAGES.map((s) => s.key));
  const [period, setPeriod] = useState("30");
  const [includeClosed, setIncludeClosed] = useState(false);
  const [traceCode, setTraceCode] = useState("");
  const [busy, setBusy] = useState(null);
  const [msg, setMsg] = useState(null);

  const now = Date.now() / 1000;
  const chosen = selectBatches(data.allBatches, { stages, periodS: periodOf(period)[2], includeClosed, now });
  const attention = chosen.filter((b) => b.active && batchFlags(b, now).some((f) => f === "expired" || f === "not traceable")).length;
  const traceBatch = data.allBatches.find((b) => b.code === traceCode);
  const live = data.status === "live" || data.at;

  const toggle = (k) => setStages((list) => (list.includes(k) ? list.filter((x) => x !== k) : STAGES.map((s) => s.key).filter((x) => x === k || list.includes(x))));
  const run = async (kind, fn) => {
    setBusy(kind);
    setMsg(null);
    try {
      await fn();
    } catch (e) {
      setMsg(`Couldn't make the report: ${e.message}`);
    } finally {
      setBusy(null);
    }
  };
  const args = () => ({ batches: data.allBatches, units: data.units, stages, period, includeClosed });

  return (
    <>
      {data.status === "offline" && (
        <p className="notice notice-warning" role="alert">
          Can't reach the tracking backend ({data.error}). These reports need it running.
        </p>
      )}
      <div className="two-col">
        <section className="card report-card">
          <FileText size={28} aria-hidden="true" />
          <h2>Batch report</h2>
          <p>Every chosen lot and batch with its quantity, what is left, supplier or flight, what it was made from and went into, where it is, its use-by and any problem (expired, not traceable, used up). The Excel file adds every link and every scan.</p>
          <div className="report-opts">
            <span className="field-label">Include</span>
            <div className="row-gap" role="group" aria-label="Stages to include">
              {STAGES.map((s) => {
                const n = data.allBatches.filter((b) => b.stage === s.key).length;
                return (
                  <button key={s.key} type="button" className={`chip ${stages.includes(s.key) ? "chip-active" : ""}`} aria-pressed={stages.includes(s.key)} onClick={() => toggle(s.key)}>
                    {s.plural} ({n})
                  </button>
                );
              })}
            </div>
            <span className="field-label">Registered</span>
            <Segmented label="Registered in" options={PERIODS.map(([k, l]) => [k, l])} value={period} onChange={setPeriod} />
            <label className="check">
              <input type="checkbox" checked={includeClosed} onChange={(e) => setIncludeClosed(e.target.checked)} /> Include closed batches
            </label>
          </div>
          <p className={!stages.length || !chosen.length ? "tone-bad" : "muted"}>
            {!stages.length
              ? "Pick at least one stage."
              : !chosen.length
                ? "Nothing matches: widen the period or include closed batches."
                : `${plural(chosen.length, "batch", "batches")}: ${stages.map((k) => { const n = chosen.filter((b) => b.stage === k).length; return `${n} ${{ ingredient: n === 1 ? "lot" : "lots", production: "production", meal: n === 1 ? "meal batch" : "meal batches" }[k]}`; }).join(", ")}${attention ? ` · ${attention} ${attention === 1 ? "needs" : "need"} attention` : ""}`}
          </p>
          <div className="row-gap">
            <button className="btn btn-primary" disabled={!!busy || !live || !chosen.length} onClick={() => run("pdf", () => downloadBatchesPdf(args()))}>
              <Download size={18} /> {busy === "pdf" ? "Preparing…" : "Download PDF"}
            </button>
            <button className="btn btn-secondary" disabled={!!busy || !live || !chosen.length} onClick={() => run("xlsx", () => downloadBatchesExcel(args()))}>
              <FileSpreadsheet size={18} /> {busy === "xlsx" ? "Preparing…" : "Export Excel"}
            </button>
          </div>
        </section>

        <section className="card report-card">
          <Route size={28} aria-hidden="true" />
          <h2>Trace report (recall)</h2>
          <p>One lot or batch on paper: what it was made from back to the suppliers, what it went into (the meal batches and flights a recall would hit), and every unit it was in, with the temperature there.</p>
          <label className="field report-opts">
            <span className="field-label">Lot or batch</span>
            <select value={traceCode} onChange={(e) => setTraceCode(e.target.value)} aria-label="Lot or batch to trace">
              <option value="">Pick one…</option>
              {STAGES.map((s) => (
                <optgroup key={s.key} label={s.plural}>
                  {data.allBatches
                    .filter((b) => b.stage === s.key)
                    .sort((a, b) => a.code.localeCompare(b.code, undefined, { numeric: true }))
                    .map((b) => (
                      <option key={b.code} value={b.code}>
                        {b.code} · {b.name}
                        {b.active ? "" : " (closed)"}
                      </option>
                    ))}
                </optgroup>
              ))}
            </select>
          </label>
          <button className="btn btn-primary" disabled={!!busy || !traceBatch} onClick={() => run("trace", () => downloadTraceReport({ batch: traceBatch, batches: data.allBatches, spec }))}>
            <Download size={18} /> {busy === "trace" ? "Preparing…" : traceBatch ? `Download trace of ${traceBatch.code} (PDF)` : "Download trace (PDF)"}
          </button>
          <p className="muted small">Also on Batch tracking → Trace, and on Find after scanning a label.</p>
        </section>
      </div>
      {msg && (
        <p className="notice notice-critical" role="alert">
          {msg}
        </p>
      )}
    </>
  );
}
