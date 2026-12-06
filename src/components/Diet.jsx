// Allergens, halal and special meal codes on batches: pickers for the forms and small badges for
// the lists. See lib/diet.js.
import { AlertTriangle, Ban } from "lucide-react";
import { ALLERGENS, DIET_TAGS, HALAL_TEXT, HALAL_TONE, MEAL_CODES, isAllergen, mealCodeOf, tagNames } from "../lib/diet.js";
import { Segmented } from "./UI.jsx";

// Toggle chips for tags. allergensOnly: just the 14 allergens (for "may contain")
export function TagPicker({ label, hint, value, onChange, allergensOnly = false }) {
  const groups = allergensOnly ? [["Allergens", ALLERGENS]] : [["Allergens", ALLERGENS], ["Diet (special meals rule these out)", DIET_TAGS]];
  const toggle = (t) => onChange(value.includes(t) ? value.filter((x) => x !== t) : [...value, t]);
  return (
    <fieldset className="bf-wide diet-pick">
      <legend className="field-label">{label}</legend>
      {hint && <p className="field-hint">{hint}</p>}
      {groups.map(([name, tags]) => (
        <div key={name} className="diet-group">
          {!allergensOnly && <span className="muted small">{name}</span>}
          <div className="chips">
            {tags.map(([k, text, more]) => (
              <button key={k} type="button" className={`chip ${value.includes(k) ? "chip-active" : ""}`} aria-pressed={value.includes(k)} title={more} onClick={() => toggle(k)}>
                {text}
              </button>
            ))}
          </div>
        </div>
      ))}
    </fieldset>
  );
}

// Halal certificate: "yes" | "no" | "unknown" ("" = not answered yet)
export function HalalPicker({ value, onChange, error }) {
  return (
    <div className="field bf-wide">
      <span className="field-label">Halal certificate</span>
      <Segmented
        label="Halal certificate"
        options={[
          ["yes", "Seen"],
          ["no", "Not halal"],
          ["unknown", "Not checked"],
        ]}
        value={value}
        onChange={onChange}
      />
      <span className={`field-hint ${error ? "tone-bad" : ""}`}>{error ?? "All meals must be halal: a lot that is not halal can't be used in production."}</span>
    </div>
  );
}

// Special meal code for a meal batch, with what it rules out
export function MealCodePicker({ value, onChange }) {
  const c = mealCodeOf(value);
  return (
    <label className="field">
      <span className="field-label">Special meal (optional)</span>
      <select value={value} onChange={(e) => onChange(e.target.value)}>
        <option value="">None (standard meal)</option>
        {MEAL_CODES.map(([k, name]) => (
          <option key={k} value={k}>
            {k} · {name}
          </option>
        ))}
      </select>
      <span className="field-hint">{c ? (c[2].length ? `Must not contain: ${tagNames(c[2]).toLowerCase()}.` : "No ingredient rule: the recipe decides.") : "GFML, VGML, NLML, ... as the airline orders them."}</span>
    </label>
  );
}

const Pill = ({ tone, children, title }) => (
  <span className={`pill ${tone ? `pill-${tone}` : ""}`} title={title}>
    {children}
  </span>
);

// One line for tables: meal code, problems, allergens
export function DietCell({ b }) {
  const tags = b.contains_all ?? [];
  const allergens = tags.filter(isAllergen);
  const may = b.may_contain_all ?? [];
  const problems = b.problems ?? [];
  if (!b.meal_code && !allergens.length && !may.length && !problems.length && b.halal_status !== "no") return <span className="muted">–</span>;
  return (
    <span className="diet-cell">
      {b.meal_code && <Pill tone={problems.some((p) => p.kind !== "halal") ? "bad" : "ok"} title={mealCodeOf(b.meal_code)?.[1]}>{b.meal_code}</Pill>}
      {problems.length > 0 && (
        <Pill tone="bad" title={problems.map((p) => p.text).join("\n")}>
          <Ban size={12} aria-hidden="true" /> {problems.some((p) => p.kind === "halal") ? "not halal" : "can't load"}
        </Pill>
      )}
      {b.halal_status === "no" && !problems.length && <Pill tone="bad">not halal</Pill>}
      {allergens.length > 0 && <span className="small">{tagNames(allergens)}</span>}
      {may.length > 0 && <span className="small muted">may contain {tagNames(may).toLowerCase()}</span>}
    </span>
  );
}

// Facts for the batch page: [label, value] pairs
export function dietFacts(b) {
  const tags = b.contains_all ?? [];
  const facts = [
    ["Allergens", tags.filter(isAllergen).length ? tagNames(tags.filter(isAllergen)) : b.stage === "ingredient" ? "None recorded" : "None from its lots"],
    ["May contain", (b.may_contain_all ?? []).length ? tagNames(b.may_contain_all) : "–"],
  ];
  const diet = tags.filter((t) => !isAllergen(t));
  if (diet.length) facts.push(["Also contains", tagNames(diet)]);
  facts.push(["Halal", <span key="h" className={`tone-${HALAL_TONE[b.halal_status] ?? "warn"}`}>{HALAL_TEXT[b.halal_status] ?? "–"}</span>]);
  if (b.stage === "meal") facts.push(["Special meal", b.meal_code ? `${b.meal_code} · ${mealCodeOf(b.meal_code)?.[1] ?? ""}` : "None"]);
  return facts;
}

// Why a batch can't be loaded, and the warnings
// loadedIn: the name of the truck or trolley it is on now, if any
export function DietNotices({ b, loadedIn }) {
  return (
    <>
      {(b.problems ?? []).map((p) => (
        <p key={p.text} className="notice notice-critical" role="alert">
          <Ban size={18} aria-hidden="true" />
          <span>
            <b>{loadedIn ? `On ${loadedIn} now: take it off.` : "Can't be loaded on a truck or trolley."}</b> {p.text}.
          </span>
        </p>
      ))}
      {(b.warnings ?? []).map((w) => (
        <p key={w} className="notice notice-warning">
          <AlertTriangle size={18} aria-hidden="true" />
          <span>{w}.</span>
        </p>
      ))}
    </>
  );
}

