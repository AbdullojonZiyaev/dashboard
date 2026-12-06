import { useEffect, useState } from "react";
import { Search, X } from "lucide-react";
import { INPUT_STAGE, STAGES, cleanCode, fmtQty, isCode, nextCode, stageOf, tsOf } from "../lib/tracking.js";
import { fmtDateTime } from "../lib/format.js";
import ExpiryInput, { EXPIRY_BAD } from "./ExpiryInput.jsx";
import { amountError, cleanFlight, codeError, flightError, leftOf, numberKeys, qtyError, textError, useByError } from "../lib/validate.js";
import { Segmented } from "./UI.jsx";
import { HalalPicker, MealCodePicker, TagPicker } from "./Diet.jsx";
import { codeClashes, tagLabel } from "../lib/diet.js";

// Check a code typed, picked or scanned as an input of a `stage` batch -> { batch } or { error }
export function checkInput(code, stage, batches, chosen = []) {
  const want = INPUT_STAGE[stage];
  const b = batches.find((x) => x.code === cleanCode(code));
  if (!want) return { error: "An ingredient lot is not made from other batches" };
  if (!b) return { error: `${cleanCode(code)} is not registered` };
  if (b.stage !== want) return { error: `${b.code} is ${article(stageOf(b.stage).label)}. ${stageOf(stage).plural} are made from ${stageOf(want).plural.toLowerCase()}.` };
  if (!b.active) return { error: `${b.code} is closed` };
  if (chosen.some((i) => i.code === b.code)) return { error: `${b.code} is in the list already` };
  const at = tsOf(b.expires_at);
  if (at && at < Date.now() / 1000) return { error: `${b.code} expired on ${fmtDateTime(at)}. Expired food can't be used.` };
  if (leftOf(b) === 0) return { error: `All of ${b.code} is used up: its ${fmtQty(b)} went into other batches` };
  if (b.halal_status === "no") return { error: `${b.code} is not halal certified${b.stage === "ingredient" ? "" : " (one of its lots)"}, and all meals must be halal` };
  return { batch: b };
}
// The meal code rules out something the chosen inputs contain -> the message, else null
export function clashText(code, inputs) {
  const c = codeClashes(code, inputs);
  return c.length ? `${code} must not contain ${c.map((x) => `${tagLabel(x.tag).toLowerCase()} (from ${x.from.join(", ")})`).join(", ")}` : null;
}
const article = (s) => `${/^[aeiou]/i.test(s) ? "an" : "a"} ${s.toLowerCase()}`;

const blank = (stage) => ({ name: "", quantity: "", quantity_unit: stageOf(stage).units[0], supplier: "", supplier_lot: "", flight: "", expires_at: "", contains: [], may_contain: [], halal: "", meal_code: "" });
const HALAL_VALUE = { yes: true, no: false, unknown: null };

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
  const [serverError, setServerError] = useState(null); // the backend refused the last save
  const [tried, setTried] = useState(false); // after a submit attempt, also show "can't be empty"
  const [qtyBad, setQtyBad] = useState(false); // the number box holds something that isn't a number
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
  const byCode = new Map(batches.map((b) => [b.code, b]));

  // One message per field; null = fine
  const err = {
    code: codeError(code, taken),
    name: textError(v.name, { max: 120, required: true, label: st.key === "ingredient" ? "Ingredient" : st.key === "production" ? "Dish" : "Meal" }),
    quantity: qtyError(v.quantity, v.quantity_unit, { bad: qtyBad }),
    supplier: stage === "ingredient" ? textError(v.supplier, { max: 120, label: "Supplier" }) : null,
    supplier_lot: stage === "ingredient" ? textError(v.supplier_lot, { max: 60, label: "Lot number" }) : null,
    flight: stage === "meal" ? flightError(v.flight) : null,
    halal: stage === "ingredient" && !v.halal ? "Say whether the halal certificate was seen" : null,
    meal_code: stage === "meal" && v.meal_code ? clashText(v.meal_code, inputs.map((i) => byCode.get(i.code)).filter(Boolean)) : null,
    expires_at: v.expires_at === EXPIRY_BAD ? "Finish the use-by" : useByError(v.expires_at),
  };
  const amountErrs = Object.fromEntries(inputs.map((i) => [i.code, amountError(i.amount, byCode.get(i.code))]));
  const errors = [...Object.values(err), ...Object.values(amountErrs)].filter(Boolean);
  // Shown at the field: a wrong value right away, an empty required one only after trying to save
  const show = (k) => (err[k] && (tried || (k === "name" ? v.name !== "" : k !== "halal")) ? err[k] : null);

  const submit = async (e) => {
    e.preventDefault();
    if (errors.length) {
      setTried(true);
      return;
    }
    setBusy(true);
    const body = {
      code: cleanCode(code),
      stage,
      name: v.name.trim(),
      quantity: v.quantity === "" ? null : Number(v.quantity),
      quantity_unit: v.quantity === "" ? null : v.quantity_unit,
      supplier: stage === "ingredient" ? v.supplier.trim() || null : null,
      supplier_lot: stage === "ingredient" ? v.supplier_lot.trim() || null : null,
      flight: stage === "meal" ? cleanFlight(v.flight) || null : null,
      ...(stage === "ingredient" ? { contains: v.contains, may_contain: v.may_contain, halal: HALAL_VALUE[v.halal] } : {}),
      meal_code: stage === "meal" ? v.meal_code || null : null,
      expires_at: v.expires_at ? new Date(v.expires_at).toISOString() : null,
      inputs: inputs.map((i) => ({ code: i.code, amount: i.amount === "" ? null : Number(i.amount) })),
    };
    setServerError(null);
    const ok = await onSubmit(body);
    setBusy(false);
    if (ok?.error) return setServerError(ok.error);
    if (ok) {
      setV(blank(stage));
      setInputs([]);
      setCodeTouched(false);
      setTried(false);
      setQtyBad(false);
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
          maxLength={40}
          aria-invalid={Boolean(err.code)}
        />
        <span className={`field-hint ${err.code ? "tone-bad" : ""}`}>
          {err.code ? (
            <>
              {err.code}.{" "}
              {codeTouched && code !== suggested && (
                <button type="button" className="link-btn" onClick={() => setCodeTouched(false)}>
                  Use {suggested}
                </button>
              )}
            </>
          ) : codeTouched && code !== suggested ? (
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
        <input value={v.name} onChange={set("name")} placeholder={st.example} autoComplete="off" maxLength={120} aria-invalid={Boolean(show("name"))} />
        {show("name") && <span className="field-hint tone-bad">{show("name")}</span>}
      </label>
      <div className="field">
        <span className="field-label">Quantity (optional)</span>
        <span className="qty-row">
          <input
            type="number"
            inputMode={st.units[0] === "meals" ? "numeric" : "decimal"}
            min="0"
            step="any"
            value={v.quantity}
            onKeyDown={numberKeys}
            onChange={(e) => {
              setQtyBad(e.target.validity.badInput);
              set("quantity")(e);
            }}
            aria-label="Quantity"
            aria-invalid={Boolean(err.quantity)}
            placeholder={stage === "meal" ? "120" : "20"}
          />
          <select value={v.quantity_unit} onChange={set("quantity_unit")} aria-label="Unit of the quantity">
            {units.map((u) => (
              <option key={u}>{u}</option>
            ))}
          </select>
        </span>
        {err.quantity && <span className="field-hint tone-bad">{err.quantity}</span>}
      </div>
      {stage === "ingredient" && (
        <>
          <label className="field">
            <span className="field-label">Supplier (optional)</span>
            <input value={v.supplier} onChange={set("supplier")} placeholder="Al Ain Farms" maxLength={120} />
            {err.supplier && <span className="field-hint tone-bad">{err.supplier}</span>}
          </label>
          <label className="field">
            <span className="field-label">Supplier's lot number (optional)</span>
            <input value={v.supplier_lot} onChange={set("supplier_lot")} placeholder="AF-2291" maxLength={60} />
            {err.supplier_lot && <span className="field-hint tone-bad">{err.supplier_lot}</span>}
          </label>
        </>
      )}
      {stage === "meal" && (
        <>
          <label className="field">
            <span className="field-label">Flight (optional)</span>
            <input value={v.flight} onChange={(e) => setV({ ...v, flight: e.target.value.toUpperCase() })} placeholder="EK202" autoCapitalize="characters" maxLength={20} aria-invalid={Boolean(err.flight)} />
            {err.flight && <span className="field-hint tone-bad">{err.flight}</span>}
          </label>
          <MealCodePicker value={v.meal_code} onChange={(x) => setV((old) => ({ ...old, meal_code: x }))} />
          {err.meal_code && <p className="notice notice-critical bf-wide">{err.meal_code}</p>}
        </>
      )}
      {stage === "ingredient" && (
        <>
          <TagPicker
            label="Contains"
            hint="From the label or the supplier's specification. Production and meal batches made from this lot get these automatically."
            value={v.contains}
            onChange={(x) => setV((old) => ({ ...old, contains: x, may_contain: old.may_contain.filter((t) => !x.includes(t)) }))}
          />
          <TagPicker label="May contain (traces)" hint="“May contain …” on the label: cross-contact at the supplier." allergensOnly value={v.may_contain} onChange={(x) => setV((old) => ({ ...old, may_contain: x.filter((t) => !old.contains.includes(t)) }))} />
          <HalalPicker value={v.halal} onChange={(x) => setV((old) => ({ ...old, halal: x }))} error={show("halal")} />
        </>
      )}
      <div className="bf-wide">
        <ExpiryInput label="Use by (optional)" value={v.expires_at} onChange={(x) => setV((old) => ({ ...old, expires_at: x }))} />
        {err.expires_at && err.expires_at !== "Finish the use-by" && <span className="field-hint tone-bad">{err.expires_at}</span>}
      </div>

      {needs && <InputsPicker stage={stage} batches={batches} inputs={inputs} setInputs={setInputs} scanning={scanning} />}

      <div className="bf-wide bf-submit">
        {tried && errors.length > 0 && (
          <p className="notice notice-critical" role="alert">
            Fix {errors.length === 1 ? "this" : `these ${errors.length}`} first: {errors.join(" · ")}
          </p>
        )}
        {serverError && (
          <p className="notice notice-critical" role="alert">
            Not saved: {serverError}
          </p>
        )}
        <button className="btn btn-primary" disabled={busy}>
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
                  {b && leftOf(b) !== null ? <span className="muted small"> · {Math.round(leftOf(b) * 1000) / 1000} {b.quantity_unit} left</span> : null}
                </span>
                <input
                  type="number"
                  inputMode="decimal"
                  min="0"
                  step="any"
                  onKeyDown={numberKeys}
                  aria-invalid={Boolean(amountError(i.amount, b))}
                  value={i.amount}
                  onChange={(e) => setInputs(inputs.map((x) => (x.code === i.code ? { ...x, amount: e.target.value } : x)))}
                  placeholder="amount"
                  aria-label={`Amount of ${i.code} used`}
                />
                <span className="muted small">{b?.quantity_unit ?? ""}</span>
                <button type="button" className="btn btn-quiet btn-icon" onClick={() => setInputs(inputs.filter((x) => x.code !== i.code))} aria-label={`Remove ${i.code}`}>
                  <X size={16} />
                </button>
                {amountError(i.amount, b) && <span className="field-hint tone-bad bf-row-err">{amountError(i.amount, b)}</span>}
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
                <span className="muted small">
                  {tsOf(b.expires_at) && tsOf(b.expires_at) < Date.now() / 1000 ? (
                    <span className="tone-bad">expired</span>
                  ) : leftOf(b) === 0 ? (
                    <span className="tone-bad">used up</span>
                  ) : leftOf(b) === null ? (
                    fmtQty(b) || "–"
                  ) : (
                    `${Math.round(leftOf(b) * 1000) / 1000} of ${fmtQty(b)} left`
                  )}
                </span>
              </button>
            </li>
          ))}
          {!hits.length && <li className="muted small">{s ? `No open ${want.label.toLowerCase()} matches “${q}”.` : `No open ${want.plural.toLowerCase()} registered yet.`}</li>}
        </ul>
      )}
    </fieldset>
  );
}
