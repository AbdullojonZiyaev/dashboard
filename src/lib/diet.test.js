import { describe, expect, it } from "vitest";
import { codeClashes, mealCodeOf, notHalal, tagNames, MEAL_CODES, ALLERGENS } from "./diet.js";
import { checkInput, clashText } from "../components/BatchForm.jsx";
import { batchLabel } from "./labels.js";
import { batchFlags } from "./batchReport.js";

const bread = { code: "P-1", stage: "production", active: true, contains_all: ["gluten"], halal_status: "yes" };
const chicken = { code: "P-2", stage: "production", active: true, contains_all: ["poultry"], halal_status: "unknown" };
const cheese = { code: "P-3", stage: "production", active: true, contains_all: ["milk", "gluten"], halal_status: "yes" };

describe("special meal codes", () => {
  it("finds what a meal code rules out, naming the inputs it comes from", () => {
    expect(codeClashes("GFML", [bread, chicken, cheese])).toEqual([{ tag: "gluten", from: ["P-1", "P-3"] }]);
    expect(codeClashes("NLML", [bread, chicken])).toEqual([]);
    expect(codeClashes("VGML", [chicken, cheese]).map((c) => c.tag)).toEqual(["milk", "poultry"]);
    expect(clashText("GFML", [bread])).toBe("GFML must not contain gluten (from P-1)");
    expect(clashText("GFML", [chicken])).toBeNull();
  });
  it("has no ingredient rule for the recipe-only codes", () => {
    expect(codeClashes("LSML", [bread, chicken, cheese])).toEqual([]);
    expect(mealCodeOf("KSML")[2]).toEqual([]);
    expect(mealCodeOf("XXXX")).toBeNull();
  });
  it("matches the backend lists", () => {
    expect(MEAL_CODES.map(([k]) => k).sort()).toEqual(["AVML", "BBML", "BLML", "CHML", "DBML", "GFML", "HNML", "KSML", "LFML", "LSML", "NLML", "VGML", "VJML"]);
    expect(ALLERGENS).toHaveLength(14);
    expect(tagNames(["tree_nuts", "root_veg"])).toBe("Tree nuts, Root vegetables");
  });
});

describe("halal", () => {
  const lot = { code: "L-4", stage: "ingredient", active: true, halal_status: "no" };
  it("refuses a lot that is not halal as an input", () => {
    expect(notHalal([lot, bread])).toEqual(["L-4"]);
    expect(checkInput("L-4", "production", [lot]).error).toMatch(/not halal certified/);
    expect(checkInput("P-1", "meal", [bread]).batch).toBe(bread);
  });
});

describe("labels and reports", () => {
  it("puts the meal code and allergens on the label", () => {
    const l = batchLabel({ code: "M-1", stage: "meal", name: "Chicken meal", meal_code: "GFML", contains_all: ["poultry", "milk"], may_contain_all: ["sesame"] });
    expect(l.title).toBe("GFML · Chicken meal");
    expect(l.note).toContain("Contains: milk");
    expect(l.note).not.toContain("poultry");
    expect(l.note).toContain("May contain: sesame");
  });
  it("flags a batch that can't be loaded", () => {
    expect(batchFlags({ stage: "meal", active: true, inputs: [{ code: "P-1" }], problems: [{ kind: "diet" }] }, 0)).toContain("breaks its special meal");
    expect(batchFlags({ stage: "ingredient", active: true, problems: [{ kind: "halal" }] }, 0)).toContain("not halal");
  });
});

import { dispatchBlock } from "../components/Dispatch.jsx";
describe("dispatch to a flight", () => {
  const meal = { code: "M-1", stage: "meal", active: true, flight: "EK202", problems: [] };
  it("allows an open, fine meal batch", () => expect(dispatchBlock(meal)).toBeNull());
  it("refuses other stages, dispatched, closed, expired and problem batches", () => {
    expect(dispatchBlock({ ...meal, stage: "production" })).toMatch(/not a meal batch/);
    expect(dispatchBlock({ ...meal, active: false, dispatched_at: "2026-12-06T10:00:00Z" })).toMatch(/dispatched on EK202 already/);
    expect(dispatchBlock({ ...meal, active: false })).toMatch(/closed/);
    expect(dispatchBlock({ ...meal, expires_at: "2020-01-01T00:00:00Z" })).toMatch(/use-by/);
    expect(dispatchBlock({ ...meal, problems: [{ kind: "diet", text: "x" }] })).toMatch(/problem/);
  });
  it("flags a dispatched batch in reports", () => {
    expect(batchFlags({ ...meal, active: false, dispatched_at: "2026-12-06T10:00:00Z", inputs: [{ code: "P-1" }] }, 0)).toEqual(["dispatched on EK202"]);
  });
});
