import { useEffect, useMemo, useState } from "react";
import { deviceInfo } from "../data/registry.js";
import { BACKEND, statusLabel, useBackendReadings, useLiveSpec } from "../lib/backend.js";
import { outOfRange } from "../lib/alerts.js";
import { fmtDateTime, fmtDateTimeSec, fmtNum, fmtSpan, fmtTimeSec, plural } from "../lib/format.js";
import { chipRevText, networkStats, resetText, RESETS, signalWord } from "../lib/network.js";
import { api } from "../lib/tracking.js";
import { setParams } from "../lib/router.js";
import { Code, StatusIcon } from "../components/Badges.jsx";
import DataTable from "../components/DataTable.jsx";
import { FilterSelect, Segmented, SidePanel, Skeleton } from "../components/UI.jsx";

const VIEWS = [
  ["current", "Current backend format"],
  ["best", "Best case (full message)"],
];
const TYPES = [
  ["telemetry", "Telemetry"],
  ["event", "Door event"],
  ["diagnostic", "Diagnostic"],
  ["boot", "Boot"],
];

// Field by field: what each format carries, and what the dashboard uses it for
const COMPARE = [
  ["Device name / ID", "yes", "yes", "Knowing which trolley, truck or room"],
  ["Temperature", "part", "yes", "One value per unit today; the full message has one per sensor (trucks have two)"],
  ["Humidity", "part", "yes", "Same as temperature"],
  ["Time the reading was taken", "yes", "yes", "timestamp (Unix seconds): buffered readings are stored at the time they were taken; without it, the time they arrived"],
  ["Sequence number", "yes", "yes", "Finding lost and duplicate messages (seq, optional)"],
  ["Door open / closed", "no", "yes", "Door alerts and the door bands on charts"],
  ["Battery and power", "no", "yes", "Low-battery and power-dip alerts"],
  ["Signal strength", "yes", "yes", "Network quality per sensor (rssi, last_send_ms, wifi_reconnects; optional)"],
  ["GPS position", "no", "yes", "Where a truck is"],
  ["SD card and buffered messages", "yes", "yes", "queued and queue_size: shows readings that arrived late and how many still wait on the node"],
  ["Sensor health (CRC, heater, errors)", "part", "yes", "Faulty-sensor alerts (status, e.g. SENSOR_ERROR)"],
  ["Boot and diagnostic messages", "part", "yes", "Restarts and why (uptime_s, reset_reason, boot_count), free memory (free_heap, min_free_heap), firmware_version, chip and access point after each boot or reconnect"],
];
const CMP_WORD = { yes: "Yes", no: "No", part: "Partly" };

const slug = (id) => deviceInfo(id).name.replace(/\s+/g, "-");

// Turns the simulated full messages into rows shaped like the backend's `readings` table
function asCurrentFormat(raw) {
  const rows = [];
  for (const { msg, at } of raw) {
    if (msg.msg_type !== "telemetry" || !msg.readings?.length) continue;
    const r = msg.readings[0]; // the current format has room for one sensor only
    if (!Number.isFinite(r.temp_c)) continue;
    rows.push({
      id: `${msg.device_id}:${msg.seq}`,
      device: slug(msg.device_id),
      temperature: r.temp_c,
      humidity: r.rh,
      source: "sensor",
      received: msg.from_buffer ? at : msg.ts,
      late: msg.from_buffer ? msg.ts : null,
    });
  }
  return rows.reverse();
}

// What the sensor units send, in two versions (requested by the team):
//   Current   – the format the backend stores today (device, temperature, humidity)
//   Best case – the full message the dashboard was designed for
export default function Readings({ ctx }) {
  const { route } = ctx;
  const p = route.params;
  const v = p.v === "best" ? "best" : "current";
  const set = (patch) => setParams(route, patch);
  if (!ctx.ready) return <Skeleton rows={10} />;

  return (
    <div className="page">
      <div className="page-head">
        <div>
          <h1>Sensor readings</h1>
          <p className="muted">What the sensor units actually send. Switch between the format the backend stores today and the full message the dashboard was designed for.</p>
        </div>
      </div>
      <div className="toolbar">
        <Segmented label="Format" options={VIEWS} value={v} onChange={(x) => set({ v: x === "current" ? null : x, unit: null, type: null, msg: null })} />
      </div>
      {v === "current" ? <CurrentView ctx={ctx} /> : <BestView ctx={ctx} />}
      <Comparison ctx={ctx} />
    </div>
  );
}

function CurrentView({ ctx }) {
  const { route, now } = ctx;
  const p = route.params;
  const backend = useBackendReadings(true);
  const [liveSpec] = useLiveSpec();
  const live = backend.status === "live";
  const simulated = useMemo(() => asCurrentFormat(ctx.rawMessages), [ctx.rawMessages]);
  const all = live
    ? backend.readings.map((r) => {
        // Shown at the time it was taken; buffered readings also say when they arrived
        const taken = Date.parse(r.measured_at ?? r.received_at) / 1000;
        const arrived = Date.parse(r.received_at) / 1000;
        return { ...r, received: taken, late: null, arrived: arrived - taken > 60 || r.queued ? arrived : null, wrongClock: r.device_time && r.time_source === "server" && r.time_synced !== false ? Date.parse(r.device_time) / 1000 : null, unsynced: r.time_synced === false };
      })
    : simulated;
  const devices = [...new Set(all.map((r) => r.device))].sort();
  const rows = p.unit ? all.filter((r) => r.device === p.unit) : all;
  const lateCount = rows.filter((r) => r.late || r.arrived).length;

  const columns = [
    {
      key: "received",
      label: live ? "measured_at" : "received_at",
      render: (r) => (
        <span>
          {fmtDateTimeSec(r.received)}
          {r.late && <span className="tone-warn small"> · measured {fmtDateTimeSec(r.late)}, sent late</span>}
          {r.arrived && <span className="tone-warn small"> · arrived {fmtDateTimeSec(r.arrived)}{r.queued ? " from the buffer" : ""}</span>}
          {r.unsynced && <span className="tone-warn small"> · node clock not set yet, timed on arrival</span>}
          {r.wrongClock && <span className="tone-bad small"> · node clock wrong: it sent {new Date(r.wrongClock * 1000).toLocaleString("en-GB", { day: "numeric", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit", second: "2-digit" })}, timed on arrival</span>}
        </span>
      ),
      sort: (r) => r.received,
    },
    { key: "device", label: "device", render: (r) => <Code>{r.device}</Code>, sort: (r) => r.device },
    { key: "status", label: "status", render: (r) => (r.status && r.status !== "NORMAL" ? <span className="tone-bad strong">{statusLabel(r.status)}</span> : <span className="muted">{r.status ?? "NORMAL"}</span>), sort: (r) => r.status ?? "" },
    { key: "t", label: "temperature", align: "right", render: (r) => (Number.isFinite(r.temperature) ? <span className={(live ? r.temperature < liveSpec.lsl || r.temperature > liveSpec.usl : outOfRange(r.temperature)) ? "tone-bad strong" : ""}>{fmtNum(r.temperature, 2, " °C")}</span> : <span className="muted">no value</span>), sort: (r) => r.temperature ?? -Infinity },
    { key: "rh", label: "humidity", align: "right", render: (r) => (Number.isFinite(r.humidity) ? fmtNum(r.humidity, 1, " %") : <span className="muted">no value</span>), sort: (r) => r.humidity ?? -Infinity },
    { key: "rssi", label: "rssi", align: "right", render: (r) => (Number.isFinite(r.rssi) ? <span className={r.rssi < -80 ? "tone-bad" : r.rssi < -70 ? "tone-warn" : ""} title={signalWord(r.rssi)}>{r.rssi} dBm</span> : <span className="muted">–</span>), sort: (r) => r.rssi ?? -Infinity },
    { key: "send", label: "last_send_ms", align: "right", render: (r) => (Number.isFinite(r.last_send_ms) ? `${r.last_send_ms} ms` : <span className="muted">–</span>), sort: (r) => r.last_send_ms ?? -Infinity },
    { key: "queue", label: "queued", render: (r) => (r.queued ? <span className="tone-warn">yes{Number.isFinite(r.queue_size) ? ` · ${r.queue_size} waiting` : ""}</span> : r.queued === false ? <span className="muted">no{r.queue_size ? ` · ${r.queue_size} waiting` : ""}</span> : <span className="muted">–</span>), sort: (r) => (r.queued ? 1 : 0) },
    { key: "source", label: "source", render: (r) => r.source },
  ];

  return (
    <>
      {backend.status === "checking" ? (
        <div className="notice">Checking the backend at <Code>{BACKEND}</Code>…</div>
      ) : live ? (
        <div className="notice notice-ok">
          <StatusIcon status="ok" />
          <span>
            <strong>Live from the backend.</strong> {plural(backend.readings.length, "reading")} from {plural(backend.devices.length, "device")}, newest first. Refreshes every 10 s.
          </span>
        </div>
      ) : (
        <div className="notice notice-warning">
          <StatusIcon status="warning" />
          <span>
            <strong>Can't reach the backend</strong> at <Code>{BACKEND}</Code> ({backend.error}). Showing simulated readings in the same format instead. Start it with <Code>docker compose up</Code> in{" "}
            <Code>system/backend</Code>; this page checks again every 10 s.
          </span>
        </div>
      )}

      <div className="stats-row">
        <div className="stat">
          <span className="stat-label">Devices</span>
          <span className="stat-value">{devices.length}</span>
        </div>
        <div className="stat">
          <span className="stat-label">Readings shown</span>
          <span className="stat-value">{rows.length}</span>
        </div>
        <div className="stat">
          <span className="stat-label">Newest</span>
          <span className="stat-value">{rows[0] ? fmtDateTimeSec(rows[0].received) : "–"}</span>
        </div>
        <div className={`stat ${lateCount ? "stat-warn" : ""}`}>
          <span className="stat-label">{live ? "Sent late from the buffer (shown at the time taken)" : "Sent late (wrong time stored)"}</span>
          <span className="stat-value">{lateCount}</span>
        </div>
      </div>

      {live && <NetworkHealth devices={backend.devices.map((d) => d.device)} latest={backend.devices} only={p.unit} />}

      <div className="toolbar">
        <FilterSelect label="Device" value={p.unit} options={devices.map((d) => [d, d])} onChange={(x) => setParams(route, { unit: x })} />
        <span className="muted small">
          Columns as stored in the <Code>readings</Code> table. {live ? "" : `Simulated time ${fmtTimeSec(now)}.`}
        </span>
      </div>
      <section className="card flush">
        <DataTable label="Readings" columns={columns} rows={rows.slice(0, 300)} rowKey={(r) => r.id} keyboard={false} defaultSort={{ key: "received", dir: "desc" }} empty="No readings yet." />
      </section>
    </>
  );
}

// Network quality and node health per live sensor over the last 24 h (see lib/network.js)
const NET_WINDOW_S = 24 * 3600;
function useNetwork(devices) {
  const [state, setState] = useState({ byDevice: {}, error: null });
  const key = devices.join(",");
  useEffect(() => {
    if (!devices.length) return;
    let stop = false;
    const load = async () => {
      const since = encodeURIComponent(new Date(Date.now() - NET_WINDOW_S * 1000).toISOString());
      try {
        const lists = await Promise.all(devices.map((d) => api(`/api/readings?device=${encodeURIComponent(d)}&since=${since}&limit=5000`)));
        if (!stop) setState({ byDevice: Object.fromEntries(devices.map((d, i) => [d, networkStats(lists[i])])), error: null });
      } catch (e) {
        if (!stop) setState((s) => ({ ...s, error: e.message }));
      }
    };
    load();
    const t = setInterval(load, 60_000);
    return () => {
      stop = true;
      clearInterval(t);
    };
  }, [key]); // eslint-disable-line react-hooks/exhaustive-deps
  return state;
}

const TONE = { good: "tone-good", fair: "tone-warn", poor: "tone-bad", unknown: "muted" };
const kb = (b) => `${Math.round(b / 1024)} KB`;

function NetworkHealth({ devices, latest = [], only }) {
  const shown = only ? devices.filter((d) => d === only) : devices;
  const { byDevice, error } = useNetwork(shown);
  // Firmware, boot count, access point and chip are sent only after a boot or a reconnect: when that
  // was more than 24 h ago, they come from /api/devices (the newest message that had them)
  const known = Object.fromEntries(latest.map((d) => [d.device, d]));
  const rows = shown
    .map((device) => {
      const s = byDevice[device];
      if (!s) return null;
      const d = known[device] ?? {};
      const n = s.node;
      const node = {
        ...n,
        firmware: n.firmware ?? d.firmware_version ?? null,
        bootCount: n.bootCount ?? d.boot_count ?? null,
        bssid: n.bssid ?? d.bssid ?? null,
        channel: n.channel ?? d.channel ?? null,
        chip: n.chip ?? d.chip_model ?? null,
        chipRevision: n.chipRevision ?? d.chip_revision ?? null,
        mac: n.mac ?? d.mac ?? null,
      };
      return { device, s: { ...s, node } };
    })
    .filter(Boolean);
  const dash = <span className="muted">–</span>;
  const columns = [
    { key: "device", label: "Sensor", render: (r) => <Code>{r.device}</Code>, sort: (r) => r.device },
    {
      key: "q",
      label: "Network",
      render: (r) => (
        <span className={`strong ${TONE[r.s.quality.level]}`} title={r.s.quality.reasons.join("; ")}>
          {r.s.quality.label}
          {r.s.quality.reasons.length > 0 && <span className="small muted"> · {r.s.quality.reasons[0]}</span>}
        </span>
      ),
      sort: (r) => ["poor", "fair", "unknown", "good"].indexOf(r.s.quality.level),
    },
    {
      key: "rssi",
      label: "Signal",
      render: (r) =>
        r.s.rssi ? (
          <span title={`Average ${Math.round(r.s.rssi.avg)} dBm, weakest ${r.s.rssi.min} dBm`}>
            {r.s.rssi.last ?? "–"} dBm <span className="muted small">{signalWord(r.s.rssi.last ?? r.s.rssi.avg)} · avg {Math.round(r.s.rssi.avg)}, min {r.s.rssi.min}</span>
          </span>
        ) : (
          dash
        ),
      sort: (r) => r.s.rssi?.avg ?? -Infinity,
    },
    {
      key: "send",
      label: "Send time",
      render: (r) => (r.s.send ? <span title={`Slowest ${r.s.send.max} ms`}>{Math.round(r.s.send.avg)} ms <span className="muted small">avg · {r.s.send.p95} ms slowest 5 %</span></span> : dash),
      sort: (r) => r.s.send?.avg ?? -Infinity,
    },
    {
      key: "lost",
      label: "Messages",
      render: (r) => (
        <span>
          {r.s.count} received
          <span className={`small ${r.s.lost ? "tone-warn" : "muted"}`}>
            {" · "}
            {r.s.lossMethod === "seq" ? `${r.s.lost} lost (${r.s.lossPct.toFixed(1)} %)` : r.s.lossMethod === "estimate" ? `≈ ${r.s.lost} missed (estimated, no seq)` : "too few to tell"}
            {r.s.duplicates ? ` · ${r.s.duplicates} repeated` : ""}
          </span>
        </span>
      ),
      sort: (r) => r.s.lossPct ?? -1,
    },
    {
      key: "rc",
      label: "Wi-Fi",
      render: (r) => {
        const n = r.s.node;
        if (r.s.reconnects === null && r.s.sendFailures === null && !n.bssid) return dash;
        return (
          <span title={n.bssid ? `Access point ${n.bssid}${n.channel !== null ? `, channel ${n.channel}` : ""}${n.accessPoints > 1 ? `; used ${n.accessPoints} access points in 24 h` : ""}` : "Access point not reported"}>
            {r.s.reconnects ?? "–"} reconnects
            <span className="muted small">
              {r.s.sendFailures !== null && <span className={r.s.sendFailures ? "tone-warn" : ""}> · {plural(r.s.sendFailures, "failed send")}</span>}
              {n.bssid && ` · AP …${n.bssid.slice(-5)}${n.channel !== null ? ` ch ${n.channel}` : ""}`}
              {n.accessPoints > 1 && ` · ${n.accessPoints} APs`}
            </span>
          </span>
        );
      },
      sort: (r) => (r.s.reconnects ?? -1) + (r.s.sendFailures ?? 0),
    },
    {
      key: "restarts",
      label: "Restarts",
      render: (r) =>
        r.s.restarts.length ? (
          <span className={r.s.restarts.some((x) => RESETS[x.reason]?.bad) ? "tone-bad" : ""} title={r.s.restarts.map((x) => `${fmtDateTime(x.at)}: ${resetText(x.reason) ?? "reason not sent"}`).join("\n")}>
            {r.s.restarts.length} <span className="small muted">last: {resetText(r.s.restarts[r.s.restarts.length - 1].reason) ?? "reason not sent"}</span>
          </span>
        ) : (
          <span className="muted">none{r.s.resetReason ? ` (started: ${resetText(r.s.resetReason)})` : ""}</span>
        ),
      sort: (r) => r.s.restarts.length,
    },
    {
      key: "buf",
      label: "Buffer",
      render: (r) =>
        r.s.buffer.late || r.s.buffer.queueNow ? (
          <span className={r.s.buffer.queueNow ? "tone-warn" : ""}>
            {r.s.buffer.late} sent late
            <span className="muted small">
              {r.s.buffer.maxDelay !== null ? ` · up to ${fmtSpan(r.s.buffer.maxDelay)} behind` : ""}
              {r.s.buffer.queueNow !== null ? ` · ${r.s.buffer.queueNow} waiting now` : ""}
              {r.s.buffer.queueMax ? ` (most ${r.s.buffer.queueMax})` : ""}
            </span>
          </span>
        ) : (
          <span className="muted">{r.s.buffer.queueNow === 0 ? "empty" : "–"}</span>
        ),
      sort: (r) => r.s.buffer.late,
    },
    { key: "up", label: "Uptime", render: (r) => (r.s.uptime !== null ? fmtSpan(r.s.uptime) : dash), sort: (r) => r.s.uptime ?? -1 },
    {
      key: "node",
      label: "Node",
      render: (r) => {
        const n = r.s.node;
        if (!n.firmware && !n.chip && n.bootCount === null) return dash;
        const tip = [n.chip && `Chip ${n.chip}${n.chipRevision !== null ? ` ${chipRevText(n.chipRevision)}` : ""}`, n.mac && `MAC ${n.mac}`, n.bootCount !== null && `${n.bootCount} boots in total`].filter(Boolean).join("\n");
        return (
          <span title={tip}>
            {n.firmware ? `v${n.firmware.replace(/^v/i, "")}` : "firmware ?"}
            <span className="muted small">
              {n.bootCount !== null && ` · boot ${n.bootCount}`}
              {n.chip && ` · ${n.chip}`}
            </span>
          </span>
        );
      },
      sort: (r) => r.s.node.firmware ?? "",
    },
    { key: "heap", label: "Free memory", render: (r) => (r.s.heap ? <span>{kb(r.s.heap.last ?? r.s.heap.min)} <span className="muted small">lowest {kb(r.s.heap.min)}</span></span> : dash), sort: (r) => r.s.heap?.min ?? -1 },
  ];
  return (
    <section className="card flush net-health">
      <div className="card-head padded">
        <h2>Network and node health · last 24 h</h2>
        <span className="muted small">From rssi, seq, last_send_ms, wifi_reconnects, send_failures, uptime_s, free_heap, min_free_heap, reset_reason, timestamp, time_synced, queued and queue_size in each message, and firmware_version, boot_count, bssid, channel, chip_model, chip_revision and mac after each boot or reconnect. Hover a value for details.</span>
      </div>
      {error && <p className="error small">Couldn't load: {error}</p>}
      <DataTable label="Network and node health" columns={columns} rows={rows} rowKey={(r) => r.device} keyboard={false} empty="Loading…" />
    </section>
  );
}

function summary(msg) {
  if (!msg.readings?.length) return null;
  return msg.readings.map((r, i) => `S${i + 1} ${fmtNum(r.temp_c, 1, "°")} ${fmtNum(r.rh, 0, "%")}${r.crc_ok === false ? " CRC✗" : ""}`).join(" · ");
}

function BestView({ ctx }) {
  const { route } = ctx;
  const p = route.params;
  const raw = ctx.rawMessages;
  const rows = useMemo(
    () =>
      raw
        .filter((x) => (!p.unit || x.msg.device_id === p.unit) && (!p.type || x.msg.msg_type === p.type))
        .reverse(),
    [raw, p.unit, p.type],
  );
  const sel = p.msg ? raw.find((x) => String(x.n) === p.msg) : null;
  const missing = Object.values(ctx.devices).reduce((a, d) => a + d.missing.size, 0);

  const columns = [
    {
      key: "ts",
      label: "Measured",
      render: (x) => (
        <span title={fmtDateTime(x.msg.ts)}>
          {fmtTimeSec(x.msg.ts)}
          {x.msg.from_buffer && <span className="tone-warn small"> · from SD buffer</span>}
        </span>
      ),
      sort: (x) => x.msg.ts,
    },
    { key: "unit", label: "Unit", render: (x) => deviceInfo(x.msg.device_id).name, sort: (x) => deviceInfo(x.msg.device_id).name },
    { key: "type", label: "Type", render: (x) => x.msg.msg_type, sort: (x) => x.msg.msg_type },
    { key: "seq", label: "Seq", align: "right", render: (x) => <span className="mono">{x.msg.seq}</span>, sort: (x) => x.msg.seq },
    { key: "readings", label: "Sensors", render: (x) => <span className="mono">{summary(x.msg) ?? (x.msg.sensors ? `map: ${x.msg.sensors.length} sensors` : "–")}</span> },
    { key: "door", label: "Door", render: (x) => x.msg.door?.state ?? "–" },
    { key: "power", label: "Battery", align: "right", render: (x) => (x.msg.power ? (x.msg.power.source === "external" ? "plugged in" : `${x.msg.power.battery_pct}%`) : "–") },
    { key: "rssi", label: "Signal", align: "right", render: (x) => (x.msg.network ? `${x.msg.network.rssi} dBm` : "–") },
    { key: "gps", label: "GPS", render: (x) => (x.msg.gps ? <span className="mono">{x.msg.gps.lat.toFixed(4)}, {x.msg.gps.lon.toFixed(4)}</span> : "–") },
  ];

  return (
    <>
      <div className="notice">
        <StatusIcon status="info" />
        <span>
          <strong>Simulated.</strong> The sensor units don't send this format yet. These are the messages in the agreed JSON format (telemetry, door events, diagnostics and boot) that the rest of the dashboard runs on.
        </span>
      </div>
      <div className="stats-row">
        <div className="stat">
          <span className="stat-label">Messages received</span>
          <span className="stat-value">{ctx.stats.received}</span>
        </div>
        <div className="stat">
          <span className="stat-label">Duplicates dropped</span>
          <span className="stat-value">{ctx.stats.duplicates}</span>
        </div>
        <div className={`stat ${missing ? "stat-warn" : ""}`}>
          <span className="stat-label">Lost (gaps in seq)</span>
          <span className="stat-value">{missing}</span>
        </div>
        <div className="stat">
          <span className="stat-label">Rejected (invalid)</span>
          <span className="stat-value">{ctx.stats.rejected}</span>
        </div>
      </div>
      <div className="toolbar">
        <FilterSelect label="Unit" value={p.unit} options={Object.keys(ctx.devices).map((id) => [id, deviceInfo(id).name])} onChange={(x) => setParams(route, { unit: x })} />
        <FilterSelect label="Type" value={p.type} options={TYPES} onChange={(x) => setParams(route, { type: x })} />
        <span className="muted small">Latest {raw.length} messages. Select one to see its JSON.</span>
      </div>
      <section className="card flush">
        <DataTable label="Messages" columns={columns} rows={rows} defaultSort={{ key: "ts", dir: "desc" }} rowKey={(x) => String(x.n)} onOpen={(x) => setParams(route, { msg: String(x.n) })} activeKey={p.msg} empty="No messages match." />
      </section>
      <SidePanel open={!!sel} onClose={() => setParams(route, { msg: null })} width={720} title={sel ? `${sel.msg.msg_type} · ${deviceInfo(sel.msg.device_id).name}` : ""} subtitle={sel && `seq ${sel.msg.seq} · measured ${fmtDateTime(sel.msg.ts)}`}>
        {sel && <pre className="json">{JSON.stringify(sel.msg, null, 2)}</pre>}
      </SidePanel>
    </>
  );
}

function Comparison({ ctx }) {
  const multi = Object.values(ctx.devices).filter((d) => Object.keys(d.sensors).length > 1);
  return (
    <section className="card">
      <h2>What each format carries</h2>
      <div className="table-wrap">
        <table className="dtable compact">
          <thead>
            <tr>
              <th>Information</th>
              <th>Current</th>
              <th>Best case</th>
              <th>What the dashboard uses it for</th>
            </tr>
          </thead>
          <tbody>
            {COMPARE.map(([f, cur, best, why]) => (
              <tr key={f}>
                <td className="strong">{f}</td>
                <td className={`cmp-${cur}`}>{CMP_WORD[cur]}</td>
                <td className={`cmp-${best}`}>{CMP_WORD[best]}</td>
                <td className="muted">{why}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {multi.length > 0 && (
        <p className="muted small">
          Example: {multi.map((d) => deviceInfo(d.id).name).join(" and ")} {multi.length > 1 ? "have" : "has"} more than one sensor. The current format sends only the first, so a fault on the
          other sensor (like Truck T-07's rear sensor in the simulation) would go unnoticed.
        </p>
      )}
    </section>
  );
}
