import { useEffect, useState } from "react";
import { Search, X } from "lucide-react";
import { INPUT_STAGE, STAGES, cleanCode, fmtQty, isCode, nextCode, stageOf } from "../lib/tracking.js";
import ExpiryInput, { EXPIRY_BAD } from "./ExpiryInput.jsx";
import { Segmented } from "./UI.jsx";

// Check a code typed, picked or scanned as an input of a `stage` batch -> { batch } or { error }
export function checkInput(code, stage, batches, chosen = []) {
  const want = INPUT_STAGE[stage];
  const b = batches.find((x) => x.code === cleanCode(code));
  if (!want) return { error: "An ingredient lot is not made from other batches" };
  if (!b) return { error: `${cleanCode(code)} is not registered` };
  if (b.stage !== want) return { error: `${b.code} is ${article(stageOf(b.stage).label)}. ${stageOf(stage).plural} are made from ${stageOf(want).plural.toLowerCase()}.` };
  if (!b.active) return { error: `${b.code} is closed` };
  if (chosen.some((i) => i.code === b.code)) return { error: `${b.code} is in the list already` };
  return { batch: b };
}
const article = (s) => `${/^[aeiou]/i.test(s) ? "an" : "a"} ${s.toLowerCase()}`;

const blank = (stage) => ({ name: "", quantity: "", quantity_unit: stageOf(stage).units[0], supplier: "", supplier_lot: "", flight: "", expires_at: "" });

// Register a batch of any stage, with what it was made from.
// stage / setStage and inputs / setInputs can be passed in, so the scan page can add scanned inputs.
// onSubmit(body) -> the new batch (truthy) when it worked; the form then clears itself.
export default function BatchForm({ batches, onSubmit, stage: stageIn, setStage: setStageIn, inputs: inputsIn, setInputs: setInputsIn, scanning = false }) {
  const [ownStage, setOwnStage] = useState("ingredient");
  const [ownInputs, setOwnInputs] = useState([]);
  const stage = stageIn ?? ownStage;
  const setStage = setStageIn ?? setOwnStage;
  const inputs = inputsIn ?? ownInputs;
  const setInputs = setInputsIn ?? setOwnInputs;

  const [v, setV] = useState(() => blank(stage));
  const [code, setCode] = useState("");
  const [codeTouched, setCodeTouched] = useState(false);
  const [busy, setBusy] = useState(false);
  const st = stageOf(stage);
  const needs = INPUT_STAGE[stage];

  // Suggest the next free code (L-4, P-2, ...) until the user types their own
  const suggested = nextCode(stage, batches);
  useEffect(() => {
    if (!codeTouched) setCode(suggested);
  }, [suggested, codeTouched]);

  const pickStage = (s) => {
    setStage(s);
    setInputs([]);
    setV((old) => ({ ...old, quantity_unit: stageOf(s).units[0] }));
    setCodeTouched(false);
  };

  const set = (k) => (e) => setV({ ...v, [k]: e.target.value });
  const taken = batches.some((b) => b.code === cleanCode(code));
  const bad = !isCode(code) || taken || !v.name.trim() || v.expires_at === EXPIRY_BAD || (v.quantity !== "" && !(Number(v.quantity) > 0));
  const badAmount = inputs.some((i) => i.amount !== "" && !(Number(i.amount) > 0));

  const submit = async (e) => {
    e.preventDefault();
    if (bad || badAmount) return;
    setBusy(true);
    const body = {
      code: cleanCode(code),
      stage,
      name: v.name.trim(),
      quantity: v.quantity === "" ? null : Number(v.quantity),
      quantity_unit: v.quantity === "" ? null : v.quantity_unit,
      supplier: stage === "ingredient" ? v.supplier.trim() || null : null,
      supplier_lot: stage === "ingredient" ? v.supplier_lot.trim() || null : null,
      flight: stage === "meal" ? v.flight.trim() || null : null,
      expires_at: v.expires_at ? new Date(v.expires_at).toISOString() : null,
      inputs: inputs.map((i) => ({ code: i.code, amount: i.amount === "" ? null : Number(i.amount) })),
    };
    const ok = await onSubmit(body);
    setBusy(false);
    if (ok) {
      setV(blank(stage));
      setInputs([]);
      setCodeTouched(false);
    }
  };

  const units = v.quantity_unit && !st.units.includes(v.quantity_unit) ? [...st.units, v.quantity_unit] : st.units;

  return (
    <form className="batch-form" noValidate onSubmit={submit}>
      <div className="field bf-wide">
        <span className="field-label">What are you registering?</span>
        <Segmented label="Stage" options={STAGES.map((s) => [s.key, s.key === "ingredient" ? s.label : s.short])} value={stage} onChange={pickStage} />
        <span className="field-hint">{stage === "ingredient" ? "Received from a supplier." : stage === "production" ? "A dish cooked from ingredient lots." : "Meals assembled from production batches, for a flight."}</span>
      </div>

      <label className="field">
        <span className="field-label">Code (on the label)</span>
        <input
          value={code}
          onChange={(e) => {
            setCode(e.target.value.toUpperCase());
            setCodeTouched(true);
          }}
          autoComplete="off"
          autoCapitalize="characters"
          aria-invalid={taken || (code !== "" && !isCode(code))}
        />
        <span className={`field-hint ${taken ? "tone-bad" : ""}`}>
          {taken ? `${cleanCode(code)} is used already.` : code && !isCode(code) ? "Letters, numbers, - and _ only." : codeTouched && code !== suggested ? (
            <button type="button" className="link-btn" onClick={() => setCodeTouched(false)}>
              Use {suggested}
            </button>
          ) : (
            "Next free code."
          )}
        </span>
      </label>
      <label className="field">
        <span className="field-label">{stage === "ingredient" ? "Ingredient" : stage === "production" ? "Dish" : "Meal"}</span>
        <input value={v.name} onChange={set("name")} placeholder={st.example} autoComplete="off" />
      </label>
      <div className="field">
        <span className="field-label">Quantity (optional)</span>
        <span className="qty-row">
          <input type="number" inputMode="decimal" min="0" step="any" value={v.quantity} onChange={set("quantity")} aria-label="Quantity" placeholder={stage === "meal" ? "120" : "20"} />
          <select value={v.quantity_unit} onChange={set("quantity_unit")} aria-label="Unit of the quantity">
            {units.map((u) => (
              <option key={u}>{u}</option>
            ))}
          </select>
        </span>
      </div>
      {stage === "ingredient" && (
        <>
          <label className="field">
            <span className="field-label">Supplier (optional)</span>
            <input value={v.supplier} onChange={set("supplier")} placeholder="Al Ain Farms" />
          </label>
          <label className="field">
            <span className="field-label">Supplier's lot number (optional)</span>
            <input value={v.supplier_lot} onChange={set("supplier_lot")} placeholder="AF-2291" />
          </label>
        </>
      )}
      {stage === "meal" && (
        <label className="field">
          <span className="field-label">Flight (optional)</span>
          <input value={v.flight} onChange={(e) => setV({ ...v, flight: e.target.value.toUpperCase() })} placeholder="EK202" autoCapitalize="characters" />
        </label>
      )}
      <div className="bf-wide">
        <ExpiryInput label="Use by (optional)" value={v.expires_at} onChange={(x) => setV((old) => ({ ...old, expires_at: x }))} />
      </div>

      {needs && <InputsPicker stage={stage} batches={batches} inputs={inputs} setInputs={setInputs} scanning={scanning} />}

      <div className="bf-wide bf-submit">
        <button className="btn btn-primary" disabled={busy || bad || badAmount}>
          {busy ? "Saving…" : `Register ${st.label.toLowerCase()} ${isCode(code) ? cleanCode(code) : ""}`}
        </button>
        {needs && !inputs.length && <span className="field-hint">Nothing linked yet: it will be shown as “not traceable” until its {stageOf(needs).plural.toLowerCase()} are linked.</span>}
      </div>
    </form>
  );
}

// "Made from": the chosen inputs with an optional amount each, and a search to add more
export function InputsPicker({ stage, batches, inputs, setInputs, scanning }) {
  const want = stageOf(INPUT_STAGE[stage]);
  const [q, setQ] = useState("");
  const [err, setErr] = useState(null);
  const s = q.trim().toLowerCase();
  const chosen = new Set(inputs.map((i) => i.code));
  const hits = batches.filter((b) => b.stage === want.key && b.active && !chosen.has(b.code) && (!s || b.code.toLowerCase().includes(s) || b.name.toLowerCase().includes(s))).slice(0, 6);
  const byCode = new Map(batches.map((b) => [b.code, b]));
  const add = (code) => {
    const r = checkInput(code, stage, batches, inputs);
    if (r.error) return setErr(r.error);
    setErr(null);
    setInputs([...inputs, { code: r.batch.code, amount: "" }]);
    setQ("");
  };

  return (
    <fieldset className="bf-wide bf-inputs">
      <legend className="field-label">Made from ({want.plural.toLowerCase()})</legend>
      <p className="field-hint">{scanning ? `Scan the labels of the ${want.plural.toLowerCase()} used, or search below.` : `Pick the ${want.plural.toLowerCase()} that went into it.`} The amount is optional.</p>
      {inputs.length > 0 && (
        <ul className="bf-chosen">
          {inputs.map((i) => {
            const b = byCode.get(i.code);
            return (
              <li key={i.code}>
                <span className="bf-chosen-name">
                  <span className="code">{i.code}</span> {b?.name}
                  {b && fmtQty(b) ? <span className="muted small"> · {fmtQty(b)}</span> : null}
                </span>
                <input
                  type="number"
                  inputMode="decimal"
                  min="0"
                  step="any"
                  value={i.amount}
                  onChange={(e) => setInputs(inputs.map((x) => (x.code === i.code ? { ...x, amount: e.target.value } : x)))}
                  placeholder="amount"
                  aria-label={`Amount of ${i.code} used`}
                />
                <span className="muted small">{b?.quantity_unit ?? ""}</span>
                <button type="button" className="btn btn-quiet btn-icon" onClick={() => setInputs(inputs.filter((x) => x.code !== i.code))} aria-label={`Remove ${i.code}`}>
                  <X size={16} />
                </button>
              </li>
            );
          })}
        </ul>
      )}
      <label className="history-search bf-search">
        <Search size={18} aria-hidden="true" />
        <input
          value={q}
          onChange={(e) => setQ(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter") {
              e.preventDefault();
              if (q.trim()) add(hits.length === 1 && !batches.some((b) => b.code === cleanCode(q)) ? hits[0].code : q);
            }
          }}
          placeholder={`Code or name of ${article(want.label)}`}
          aria-label={`Add ${article(want.label)}`}
          autoComplete="off"
        />
      </label>
      {err && <p className="notice notice-critical">{err}</p>}
      {(s || !inputs.length) && (
        <ul className="history-hits">
          {hits.map((b) => (
            <li key={b.code}>
              <button type="button" onClick={() => add(b.code)}>
                <span className="code">{b.code}</span>
                <span className="hit-meal">{b.name}</span>
                <span className="muted small">{fmtQty(b) || "–"}</span>
              </button>
            </li>
          ))}
          {!hits.length && <li className="muted small">{s ? `No open ${want.label.toLowerCase()} matches “${q}”.` : `No open ${want.plural.toLowerCase()} registered yet.`}</li>}
        </ul>
      )}
    </fieldset>
  );
}
