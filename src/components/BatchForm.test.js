import { describe, expect, it } from "vitest";
import { checkInput } from "./BatchForm.jsx";

const soon = new Date(Date.now() + 86400e3).toISOString();
const past = new Date(Date.now() - 3600e3).toISOString();
const batches = [
  { code: "L-1", stage: "ingredient", name: "Chicken", active: true, quantity: 20, quantity_unit: "kg", used_amount: 5, expires_at: soon },
  { code: "L-2", stage: "ingredient", name: "Rice", active: true, quantity: 10, quantity_unit: "kg", used_amount: 10 },
  { code: "L-3", stage: "ingredient", name: "Fruit", active: true, expires_at: past },
  { code: "L-4", stage: "ingredient", name: "Old", active: false },
  { code: "P-1", stage: "production", name: "Grilled chicken", active: true },
];

describe("scanned inputs (phone New batch)", () => {
  it("takes an open lot with some left", () => expect(checkInput("l-1", "production", batches).batch.code).toBe("L-1"));
  it("refuses expired, used up, closed, wrong stage, unknown and twice", () => {
    expect(checkInput("L-3", "production", batches).error).toMatch(/expired on .*Expired food can't be used/);
    expect(checkInput("L-2", "production", batches).error).toMatch(/used up/);
    expect(checkInput("L-4", "production", batches).error).toMatch(/closed/);
    expect(checkInput("P-1", "production", batches).error).toMatch(/production batch/);
    expect(checkInput("X-9", "production", batches).error).toMatch(/not registered/);
    expect(checkInput("L-1", "production", batches, [{ code: "L-1" }]).error).toMatch(/already/);
    expect(checkInput("L-1", "ingredient", batches).error).toMatch(/not made from/);
  });
});
