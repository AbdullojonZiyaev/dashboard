# Meal Track & Trace dashboard (prototype)

A React + Recharts dashboard for the Airline Ready-Meal Track & Trace project, built to the interface
guide in DESIGN.md (the team's design notes). It shows where every meal batch is, its temperature on the
way, which flights are ready, the alerts with what to do next, and the health of each ESP32-S3 sensor node. In the DFDs this is process 6.0 (mainly 6.1 Monitoring
and 6.4 Alerts) for the dashboard operator and the food safety manager.

## Run it

Requires Node.js 20 or newer.

```bash
npm install
npm run dev      # http://localhost:5173
npm test         # unit tests for message handling and alerts
npm run build    # production build in dist/
```

Without a backend the dashboard uses a **built-in simulator** that sends messages in the exact JSON format
the sensor nodes use. It replays the last 12 hours, then keeps running at 12× speed (one 60 s reading every
5 s). The **Simulation** menu in the top bar switches between Paused, 1× (real time), 12×, 60× and 300×. It simulates six units (three trolleys, two trucks, one cold room) and includes these scenarios so every feature has something to show:

| Unit | Scenario |
|---|---|
| Truck T-07 | Door left open for 15 min about 80 min ago (a resolved excursion) |
| Truck T-07 | Cooling fault on the rear sensor (ch 1) for the last 12 min (a live excursion) |
| Trolley C-104 | Network outage 40–25 min ago: messages buffered on the SD card and sent late |
| Trolley C-104 | Two messages lost about 100 min ago, and the last restart was a watchdog reset |
| Cold Room 2 | No door sensor fitted (the door is optional) |
| Flight FL 203 | Its meals are on Truck T-07 when the rear sensor warms up: two batches turn "Act now" |
| Flight FL 117 | One batch is packed 70 min late, so the flight shows "Check soon" until it is packed |
| Batch …-0377 | Missed its flight and expired in Cold Room 2 twenty minutes before the dashboard opened |

Meal batches and flights are simulated in `src/data/meals.js`: a flight departs every 75 minutes and each
batch moves Kitchen → Cold Room 2 → trolley (3 h before departure) → truck → aircraft. Each batch's
temperature comes from the sensor of the unit it is in.
| Trolley C-118 | Runs on battery and drops below 20 % (low-battery alert); last restart was a brownout |

## Screens

| Screen | What it answers |
|---|---|
| **Home** | "Is everything OK?" Attention banner with a button per problem (one green line when all is fine), 4 summary tiles, where meals are now (Kitchen → Cold storage → Truck → Aircraft), **batches in each unit (live)** when the backend has units registered, storage at a glance |
| **Alerts** | One list: Act now → Check soon → Info, then Handled and Resolved (folded). Similar alerts are grouped. Each opens a side panel: what happened, last-hour chart, affected meals, what to do, **Mark as fixed** (with Undo). New alerts wait behind a "N new alerts · Show" pill |
| **Find a meal** | **Scan a label** opens the camera: scan any QR label (ingredient lot, production batch, meal batch or unit) and its details open from the live backend: for a batch, what it was made from, what it went into, flights, and every unit it has been in with the temperature there; for a unit, its temperature and what is inside. Typing a code (here or in the top search bar) does the same. The example meals (B-…) still open the simulated view: header card, journey timeline, temperature chart |
| **Batch tracking** | Live from the backend, for the three stages of the process flow: **ingredient lot** (from a supplier) → **production batch** (a dish cooked from lots) → **meal batch** (meals assembled from production batches, for a flight). Tabs: **Storage** (each truck, trolley, fridge and cold room with its sensor temperature and what is inside, filter by type, batches in no unit); **Batches** (every batch of every stage: filter by stage, search, made from / used in, where now, use-by; batches with nothing linked are flagged "not traceable"); **Flights** (meal batches per flight: meals, how many are on a trolley or truck, expired or untraceable ones, ingredient lots used); **Trace** (one batch: *Made from* back to the ingredient lots and suppliers, *Went into* forward to the meal batches and flights, i.e. what a recall would hit, and *Where it has been*: every unit, from when to when, who scanned it and the temperature there, with a CSV); **Latest scans**; **Manage** (admins sign in; sub-tabs **Batches** (open ones, one stage at a time: register, link inputs to a batch registered without them, print QR labels, **Dispatch** a meal batch to its flight (closes it), close, delete), **Units** (in service: add, label, link to a sensor, take out of service, delete), **Closed** (batches closed and units taken out of service in the last 30 days, with when and by whom, filtered by lots / production / meals / units: reopen or delete) and **Accounts**). Delete is for something added by mistake: the backend refuses to delete a batch that went into another batch, or a unit anything was ever scanned into; close those instead. The use-by is set as days from now (+1 … +7 days or any number) or by picking a date. Forms check each field as you type, with the same rules as the backend (`src/lib/validate.js`): quantities above 0 (a minus can't be typed), whole numbers for meals / pcs / portions, no more of an input than is left of it, flights like EK202, no use-by in the past, codes, sensor IDs, usernames and 8+ character passwords |
| **Scanner** (`#/scan`, phone) | For data loggers, outside the dashboard. Sign in, then **Move a batch**: scan a batch label and a unit label (either order) with the phone camera, or type the code; confirm. A batch already in a unit is **moved** (shown in amber: "Move M-1042 from Truck T-07 → Trolley C-104"). Keeps the unit for loading several batches; can take a batch out of its unit. Or **New batch**: pick the stage, scan the labels of what went in (ingredient lots for a production batch, production batches for a meal batch; wrong stage, closed or unknown codes are refused with a message), optionally type the amount used, fill in the name, quantity, supplier or flight and use-by; then **Print label** and **Put it in a unit**. Or **Dispatch**: scan a meal batch as its trolley leaves for the aircraft, type the flight if it has none, confirm: it goes on that flight and is closed (refused for an expired batch, another flight than the one set, or one that breaks its special meal or isn't halal). The code is suggested (L-5, P-3, M-12). Camera needs https:// (or localhost) |
| **Control chart** | Temperature control chart per location and sensor, from the **live backend** (current format: one sensor per device, from `/api/readings`; opens on **All time** since live data is sparse) or the **best case** simulated data: readings with the centre line (CL), control limits (UCL / LCL, calculated from the sensor's data) and specification limits (USL / LSL, the fixed safety limits). Flags readings outside the limits, 6 rising or falling readings in a row (trend) and 8 on one side of CL (shift), with an alert history and a table of all sensors |
| **Devices** | Sensor box health: signal (bars + words, **?** explains dBm), power ("Plugged in" / "On battery"), memory card, firmware, missing messages |
| **Sensor readings** | What the sensor units send, in two versions: **Current backend format** (device, temperature, humidity, live from the backend API, or simulated in the same shape when it isn't running) and **Best case** (the full JSON message the dashboard was designed for, each one viewable as JSON), plus a field-by-field comparison |
| **Reports** | **Batch report** (live backend; PDF or Excel): pick the stages (ingredient lots / production / meal batches), the period they were registered in and whether to include closed ones; a summary per stage (open, closed, in a unit, expired, not traceable, used up) and a table per stage with quantity, what is left, supplier or flight, made from / went into, where it is, use-by and flags. The Excel file adds a Links sheet (what went into what, with amounts) and a Scans sheet. **Trace report (PDF)** for one lot or batch, for a recall: the batch, the recall impact (production and meal batches, meals, flights), made from back to the suppliers, went into, and every unit it was in with the temperature there (also a **Trace report** button on Batch tracking → Trace and on Find). The simulated **Food safety report (PDF)** and **Export Excel** (summary, units, alerts, batches, flights, readings, door events, device health) are below |
| **Settings** | Theme (light default, dark, match device), comfortable / compact rows, large text for tablets, what the dashboard shows, tour, wall screen |

Design rules applied everywhere (DESIGN.md): one status = same icon + word + color (OK ✓ green, Check soon ⚠
amber, Act now ! red, No signal ◌ grey) and status colors are used for nothing else; brand blue for actions;
Inter with JetBrains Mono for codes; tabular numbers; 44 px targets (56 px in large/tablet mode); one primary
button per view; plain sentences with the next step; relative times with the exact time on hover.

Navigation has 9 pages (DESIGN.md's limit): Batches, Storage and Flights became tabs of Batch tracking. Their old
simulated pages still open from the simulated alerts and Home tiles, with a note linking to the real tab.

Screen sizes: full side nav from 1440 px, icons only below that, and below 1024 px a bottom bar (Home, Alerts,
Find, Tracking) with **More** for every other page. Every page works on a phone; below 768 px table rows become
cards (label: value) with a **Sort by** menu in place of the column headers.

Also: top-bar search that accepts barcode scans from anywhere (green flash + beep, or a red message);
keyboard shortcuts `/` search, `A` alerts, `J`/`K` rows, `Esc` close, `?` help; "Show as table" under every
chart; skeleton loading; a 3-step optional tour; a wall screen (dark, Home and Alerts every 20 s, full-width red
bar for Act-now problems).

## Assistant (chatbot)

The assistant sends your question and a summary of the current dashboard data to Claude (`claude-opus-5-5`)
through a small endpoint, `POST /api/chat`, that runs inside the Vite server (`server/chatPlugin.js`). The API key
stays on the server and is never sent to the browser.

```bash
export ANTHROPIC_API_KEY=sk-ant-...   # or sign in once with `ant auth login`
npm run dev
```

Without a key the assistant still works with **offline answers**: built-in replies for summaries, alerts,
temperatures, doors, batteries, signal and any unit by name. The panel header shows which mode is active.
The endpoint only exists in `npm run dev` and `npm run preview`; a static build on another web server uses the
offline answers until the FastAPI backend provides `/api/chat`.

## Allergens, halal and special meals (`src/lib/diet.js`, `src/components/Diet.jsx`)

Recorded once, on the **ingredient lot** when it is received (Manage → Batches → New batch, or the phone's
New batch): **Contains** (the 14 major allergens, plus diet tags the airline's special meals rule out:
beef, other meat, poultry, raw fish, gelatine, animal fat, honey, root vegetables), **May contain (traces)**
and the **halal certificate** (seen / not halal / not checked; it must be answered). Production and meal
batches get them from every lot they were made from: nobody types them again.

A **meal batch** can be a special meal (GFML, VGML, NLML, AVML, VJML, HNML, BBML, KSML, CHML, BLML, DBML, LFML,
LSML, as on the Emirates dietary page). The form says at once if a picked production batch contains
something the code rules out (GFML: gluten, NLML: milk, VGML: anything animal, ...), and the backend
refuses it. A lot that is not halal can't be used in production (all meals must be halal).

When a lot is corrected later (Manage → Batches → **Allergens**, e.g. the supplier reports undeclared
milk), it is saved and the message lists the special meals made from it that now break their code. Those,
and anything made from a non-halal lot, show **can't load** in the Allergens column, a red notice on
Batches and on the batch's Trace page, and the backend refuses to scan them into a truck or trolley
(a fridge or cold room is fine). Admins can change a meal batch's code (**Meal code**). QR labels print
the meal code, "Contains: …" and "May contain: …"; the batch and trace reports list allergens, halal and
the special meal.

## Live sensor alerts (`src/lib/liveAlerts.js`)

The backend raises and stores the alerts of the real sensors (`/api/alerts`, see the backend README), so
everyone sees the same ones and they are kept after they end. The dashboard reads them every 15 s and shows
them with the simulated ones (bell, Alerts page, Home banner, wall screen, pop-up):

- **Too warm / too cold** (Act now): a reading outside the shared safe range (USL/LSL, Control chart page).
  The sentence names the unit the sensor is fitted to (Batch tracking → Manage → Sensor) and the batches inside;
  the alert shows the last hour of readings, the warmest or coldest reading, and links to the batches, the
  control chart and Batch tracking.
- **No data** (Check soon; Act now when batches are inside): a sensor fitted to a unit has been quiet for 5 of its
  usual intervals, and at least 5 min.
- **Sensor error** (Check soon; Act now when batches are inside): the node reports the sensor as faulty
  (`status` such as `SENSOR_ERROR`, no values). Shows the status, how many fault reports and the last good
  reading; ends at the next `NORMAL` reading. While it lasts, the unit card shows "Sensor error · last good …",
  Batch tracking counts it under the temperature summary, and Sensor readings shows the status column in red.

**Mark as fixed** on a live alert asks the person to sign in and saves what was done with their name, for
everyone; it can be recorded after the alert ended ("Record what was done"). Undo: that person or an admin.
Alerts that ended in the last 7 days are under **Resolved**, with who fixed them or "nothing recorded yet".
Live alerts use the real clock and are marked **live**; the simulated alerts keep the simulation's clock, and
"Mark as fixed" on them is kept in the browser only.

## Network and node health (`src/lib/network.js`)

Sensor readings → Current backend format shows, per live sensor over the last 24 h: an overall verdict (Good /
Fair / Poor, with the reason), signal (latest, average and weakest `rssi`), send time (average and slowest 5 % of
`last_send_ms`), messages received and lost (gaps in `seq` within one boot; repeats counted as duplicates;
without `seq`, an estimate from the gaps in time for a steady sender), Wi-Fi (reconnections, failed sends from
`send_failures`, and the access point from `bssid` and `channel`), restarts (when `uptime_s` or `seq` goes back)
with why (`reset_reason`), the node (`firmware_version`, `boot_count`, `chip_model`, `chip_revision`, `mac`; the
node sends these only after a boot or reconnect, so older ones come from `/api/devices`), uptime and free memory
(`free_heap` latest, lowest of `free_heap` and `min_free_heap`).
Poor: average signal under −80 dBm, over 5 % lost or the slowest sends over 3 s. Fair: under −70 dBm, over 1 %
lost, over 1.5 s, or a restart after a power dip, crash or watchdog. Sensors that send none of these fields show
"Not reported". The readings table shows the date with the time, and `rssi` and `last_send_ms` columns.

Buffered readings (`timestamp`, `queued`, `queue_size`): every chart, trace report, unit card and alert uses the
time a reading was taken (`measured_at`). The readings table shows that time, adds "arrived … from the buffer"
when it came over a minute later, a `queued` column, and "node clock wrong" when the node's timestamp could not be
trusted, or "node clock not set yet" when the node sent `time_synced: false` (either way the reading is timed on
arrival). The network table adds a Buffer column: how many readings came
late, how far behind, and how many still wait on the node.

## Control chart limits (`src/lib/spc.js`)

USL and LSL are fixed, not calculated: the food-safety limits in `src/config.js` (0–5 °C) for the simulated data, and for the live backend sensors one safe range shared by everyone, stored in the backend and changed by an admin on the Control chart page (default 20–25 °C, since the test sensor is at room temperature; the backend raises the alerts against it, and it also highlights readings on the Sensor readings page and Batch tracking). UCL, CL and LCL are calculated from the
last 12 h of each sensor's readings (one per chosen interval), or from all of them when the period is **All time**. Until the QA team provides its formula they use the
standard individuals (I-MR) chart: CL = mean, UCL/LCL = CL ± 3 × MR̄ / 1.128, where MR̄ is the average difference
between consecutive readings. To use another formula, change `controlLimits()` only.

## Connect it to the backend

The **Sensor readings** page reads the backend API (`../backend`) through the dev server: `/backend/*` is
forwarded to `http://127.0.0.1:8000` (set `BACKEND_URL` to change it). Start the backend with
`docker compose up` in `system/backend`, then `npm run dev` here.

**Batch tracking** and the **Scanner** need the backend too, and an account: create the first admin on the
server (see `../backend/README.md`), then add the data loggers under **Batch tracking → Manage**. Print the QR
labels there: each one is a link to `https://<server>/#/scan?batch=…` (or `?unit=…`), so the phone's own
camera app also opens the scanner with that code filled in.

### On the server (Docker)

`Dockerfile` builds the dashboard (runs the tests, then `npm run build`) and serves the result with nginx
(`nginx.conf`). No `dist/` folder is needed on the server. nginx forwards `/backend/*` to the API container
(`http://api:8000`) over the shared Docker network `catering` (GET, POST, PATCH; sign-in is rate-limited to
10 a minute per address), so the same build works locally and on the server.

```bash
# backend first: it creates the "catering" network
cd backend && docker compose up -d --build
# dashboard: clone this repo on the server once, then for every update
git pull && docker compose up -d --build
curl -s localhost/backend/health      # should print {"status":"ok","database":"connected"}
```

The chatbot's `/api/chat` endpoint doesn't exist on nginx, so the assistant uses its offline answers there.

For the live feed of the other screens, set the WebSocket endpoint in `.env`:

```
VITE_WS_URL=ws://localhost:8000/ws/telemetry
```

Each WebSocket frame must be one message, or an array of messages, **in the same JSON format the sensor nodes
send**. The backend can forward what it receives after validating and storing it.

## How messages are handled (`src/data/store.js`)

| Situation | What the dashboard does |
|---|---|
| Missing `msg_type`, `device_id`, `ts` or `seq` | Rejects the message and counts it |
| `seq` already seen | Drops it as a duplicate |
| Jump in `seq` | Marks the skipped numbers as missing; a late copy (`from_buffer: true`) clears them |
| `from_buffer: true` | Adds the data to the history in time order, but never overwrites the latest state |
| `crc_ok: false`, or `status` not `ok` | Shows the sensor problem, does not plot the value |
| `msg_type: "event"` | Records a door change at its exact `ts` |
| `system` / `power` / `storage` / `network` present | Updates the health cards (the full message every 10–30 min) |
| `msg_type: "boot"` | Restarts sequence tracking and stores the sensor map |

### Assumptions to confirm with the firmware team

- **Boot message sensor map:** the spec says the boot message carries the "sensor serial-to-channel map" but
  not its format. The dashboard expects `"sensors": [{ "sensor_id", "model", "mux", "ch" }]`.
- **Sequence after reboot:** the dashboard assumes `seq` restarts after a boot message.
- **Door events:** expected to carry `door.state` (and `gps`), as in the sending schedule.
- **Cellular `network` fields:** when `type` is `cellular`, `ssid` and `channel` may be missing; the dashboard
  handles that.

## Alerts (`src/lib/alerts.js`)

| Alert | Severity | Rule |
|---|---|---|
| Too warm / too cold | Act now | Latest reading outside the limits; "since" is when the readings first went out of range |
| No data received | Act now | Nothing for 3 × `interval_s` |
| Door open too long | Check soon | Open longer than `alarm_threshold_s` (default 120 s), or `door.alarm` is true |
| Sensor error / corrupted reading | Check soon | `status` not `ok`, or `crc_ok` false |
| Unexpected restart | Check soon | `reset_reason` is `brownout`, `watchdog` or `panic` |
| Low battery, SD missing, SD write errors | Check soon | On battery below 20 %, `sd_present` false, `write_errors` > 0 |
| Messages missing / buffered, weak signal, RTC time, heater ran | info | Gaps in `seq`, `buffered_msgs` > 0, RSSI below −80 dBm, `ts_source` is `rtc`, heater ran in the last 5 min |
| Batch expired | Act now | A batch on the ground is past its expiry time (`src/data/meals.js`) |
| Meals expiring soon | Check soon | Batches that expire in under 6 hours, grouped into one alert |
| Flight not ready | Check soon | Under 3 hours to departure and a batch is not on a trolley yet |

Every alert has a plain sentence ("Truck T-07 is too warm (6.8 °C) for 12 min") and next steps.

**The temperature limits (0–5 °C) are placeholders.** The real limits come from the approved HACCP plan and
should be loaded from the backend (D4 Users & Safety Limits). Change them in `src/config.js` until then.

## Project structure

```
src/
  config.js              limits and thresholds (placeholders)
  data/
    feed.js              chooses the simulator or the backend WebSocket
    simulator.js         generates sample messages in the sensor JSON format
    store.js             turns messages into dashboard state (duplicates, gaps, buffering)
    registry.js          which trolley / truck / room each device belongs to (from the backend later)
    meals.js             simulated batches and flights, batch status, journey timeline
    store.test.js        unit tests
  lib/
    alerts.js            alert rules
    format.js            time and number formatting
    describe.js          status, signal (dBm) and power in plain words
    stats.js             min / avg / max, time in range, excursions
    spc.js               control chart limits and rules (UCL / CL / LCL, trend, shift)
    backend.js           reads readings and devices from the backend API
    tracking.js          batch tracking: API calls, sign-in session, QR code text, units' contents
    labels.js            printable QR labels (qrcode)
    diet.js              allergens, diet tags, halal, special meal codes (same lists as the backend)
    view.js              Customize view options
    router.js            hash routes (#/page/arg?filters) so Back keeps filters
    prefs.js             theme, density, handled alerts, recent meals (browser storage)
    export.js            Excel export (ExcelJS, loaded on demand)
    report.js            PDF report (jsPDF, loaded on demand)
    assistant.js         data summary for the chatbot + offline answers
    lib.test.js          unit tests
  components/            Shell (top bar, nav, search), DataTable, TempChart, BatchView, UnitDetail,
                         UI (side panel, menu, tiles, toasts), Badges, CustomizeView, ChatPanel
  components/ControlChart.jsx  the control chart
  components/QrScanner.jsx     camera QR reader (BarcodeDetector, or jsQR loaded on demand)
  components/SignIn.jsx        sign-in form (scanner and Manage)
  components/BatchForm.jsx     register a batch of any stage with its inputs (scanner and Manage)
  components/ExpiryInput.jsx   use-by: days from now (+1 … +7 days) or pick a date
  lib/validate.js              form checks (same rules as the backend), with tests
  lib/batchReport.js           batch report (PDF, Excel) and trace report (PDF) from the backend data, with tests
  pages/                 Home, Alerts, Find, Batches / Storage / Flights (old simulated pages, not in the nav;
                         Storage is also Devices), Control, Readings,
                         Tracking, Scan (phone page, rendered without the dashboard), Reports, Settings
server/
  chatPlugin.js          POST /api/chat → Claude (dev and preview servers)
```

## Not in this prototype

Sign-in for the dashboard itself (only the Scanner and Batch tracking → Manage have accounts), roles beyond data logger / admin (the user menu, "I'm on it" ownership, operator vs supervisor buttons and the
per-station operator screen wait for that plan), the site switcher, actions that change data (Move, Hold,
New batch, Release: they need the backend), Arabic / right-to-left, escalation to the food safety manager,
scheduled reports, flight departure times (the backend only knows the flight number), stock levels (amounts
used are recorded but not subtracted), removing a wrong input link, and linking the live batch tracking to the
simulated batches and flights on Home, Alerts and Find (Find also opens real backend batches and units). "Mark as fixed" is saved in the
browser only.
