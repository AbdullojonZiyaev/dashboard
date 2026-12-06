// Allergens, diet tags, halal and special meal codes. The same lists as the backend (tracking.py,
// also served at GET /api/diet); the backend is the one that enforces them.
//
// Recorded on ingredient lots when they are received; production and meal batches get them from
// the lots they were made from. The backend sends for every batch:
//   contains / may_contain / halal   what was recorded (ingredient lots only)
//   contains_all / may_contain_all   from every lot it was made from, all the way back
//   halal_status                     "yes" | "no" | "unknown"
//   meal_code                        special meal (meal batches), e.g. "GFML"
//   problems [{kind, text, codes}]   why it can't go on a truck or trolley; warnings [text]

export const ALLERGENS = [
  ["gluten", "Gluten", "wheat, rye, barley, oats"],
  ["crustaceans", "Crustaceans"],
  ["molluscs", "Molluscs"],
  ["egg", "Egg"],
  ["fish", "Fish"],
  ["peanuts", "Peanuts"],
  ["tree_nuts", "Tree nuts"],
  ["soy", "Soy"],
  ["milk", "Milk"],
  ["sesame", "Sesame"],
  ["mustard", "Mustard"],
  ["celery", "Celery"],
  ["lupin", "Lupin"],
  ["sulphites", "Sulphites"],
];
export const DIET_TAGS = [
  ["beef", "Beef or veal"],
  ["meat", "Other meat", "lamb, goat, ..."],
  ["poultry", "Poultry"],
  ["raw_fish", "Raw or smoked fish"],
  ["gelatine", "Animal gelatine"],
  ["animal_fat", "Animal fat or rennet"],
  ["honey", "Honey"],
  ["root_veg", "Root vegetables", "onion, garlic, ginger, potato, carrot, mushroom, radish, turmeric"],
];
const ALL = [...ALLERGENS, ...DIET_TAGS];
export const tagLabel = (t) => ALL.find(([k]) => k === t)?.[1] ?? t;
export const tagNames = (tags = []) => tags.map(tagLabel).join(", ");
export const isAllergen = (t) => ALLERGENS.some(([k]) => k === t);

const ANIMAL = ["beef", "meat", "poultry", "fish", "crustaceans", "molluscs", "gelatine", "animal_fat"];
const VEGAN = [...ANIMAL, "egg", "milk", "honey"];
// Special meal codes (as on the Emirates dietary page) and the tags each rules out.
// Empty: the recipe decides (low salt, diabetic, ...), nothing to check from the ingredients.
export const MEAL_CODES = [
  ["GFML", "Gluten friendly", ["gluten"]],
  ["NLML", "Low lactose", ["milk"]],
  ["VGML", "Vegan", VEGAN],
  ["AVML", "Indian vegetarian", [...ANIMAL, "egg"]],
  ["VJML", "Vegetarian Jain", [...VEGAN, "root_veg"]],
  ["HNML", "Non-vegetarian Hindu", ["beef", "raw_fish"]],
  ["KSML", "Kosher", []],
  ["BBML", "Baby", ["gluten", "egg", "fish", "crustaceans", "molluscs"]],
  ["CHML", "Child", []],
  ["BLML", "Bland", []],
  ["DBML", "Diabetic", []],
  ["LFML", "Low fat", []],
  ["LSML", "Low salt", []],
];
export const mealCodeOf = (code) => MEAL_CODES.find(([k]) => k === code) ?? null;
export const mealCodeText = (code) => (mealCodeOf(code) ? `${code} · ${mealCodeOf(code)[1]}` : code);

// What a meal made from `inputs` (batches from the backend, with contains_all) would break if it
// were `code`: [{ tag, from: [input codes] }]. The same check the backend makes; shown while filling in the form.
export function codeClashes(code, inputs) {
  const banned = mealCodeOf(code)?.[2] ?? [];
  const out = [];
  for (const [tag] of ALL) {
    if (!banned.includes(tag)) continue;
    const from = inputs.filter((b) => (b.contains_all ?? b.contains ?? []).includes(tag)).map((b) => b.code);
    if (from.length) out.push({ tag, from });
  }
  return out;
}

// Inputs that are not halal certified (they can't be used: all meals must be halal)
export const notHalal = (inputs) => inputs.filter((b) => b.halal_status === "no").map((b) => b.code);

export const HALAL_TEXT = { yes: "Halal certified", no: "Not halal", unknown: "Halal not recorded" };
export const HALAL_TONE = { yes: "ok", no: "bad", unknown: "warn" };

// Batches with a problem (can't be loaded on a truck or trolley)
export const blocked = (batches) => batches.filter((b) => b.problems?.length > 0);
