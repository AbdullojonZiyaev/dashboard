import { describe, expect, it } from "vitest";
import { amountError, codeError, flightError, leftOf, passwordError, qtyError, textError, useByError, usernameError } from "./validate.js";

describe("form checks", () => {
  it("quantity: above 0, not huge, whole for counted units", () => {
    expect(qtyError("", "kg")).toBeNull();
    expect(qtyError("2.5", "kg")).toBeNull();
    expect(qtyError("-3", "kg")).toMatch(/more than 0/);
    expect(qtyError("0", "kg")).toMatch(/more than 0/);
    expect(qtyError("2000000", "kg")).toMatch(/too large/);
    expect(qtyError("120.5", "meals")).toMatch(/whole number/);
    expect(qtyError("120", "meals")).toBeNull();
    expect(qtyError("", "kg", { bad: true })).toMatch(/type a number/);
  });
  it("amount: no more than what is left of the input", () => {
    const lot = { code: "L-1", quantity: 20, quantity_unit: "kg", used_amount: 15 };
    expect(leftOf(lot)).toBe(5);
    expect(amountError("5", lot)).toBeNull();
    expect(amountError("6", lot)).toBe("Only 5 kg of L-1 is left");
    expect(amountError("-1", lot)).toMatch(/more than 0/);
    expect(amountError("50", { code: "L-2", quantity: null })).toBeNull(); // unknown quantity: can't check
    expect(leftOf({ quantity: 10, used_amount: 12 })).toBe(0);
  });
  it("flight, code, text", () => {
    expect(flightError("ek 202")).toBeNull();
    expect(flightError("FZ1234")).toBeNull();
    expect(flightError("hello")).toMatch(/EK202/);
    expect(codeError("L-1")).toBeNull();
    expect(codeError("L-1", true)).toMatch(/used already/);
    expect(codeError("a b")).toMatch(/Letters/);
    expect(codeError("")).toMatch(/code/);
    expect(textError("  ", { required: true, label: "Name" })).toBe("Name can't be empty");
    expect(textError("x".repeat(121), { max: 120, label: "Name" })).toMatch(/too long/);
  });
  it("use-by: not in the past, not 10+ years away", () => {
    const now = new Date("2026-12-03T10:00").getTime();
    expect(useByError("", now)).toBeNull();
    expect(useByError("2026-12-06T10:00", now)).toBeNull();
    expect(useByError("2026-12-01T10:00", now)).toMatch(/past/);
    expect(useByError("2040-01-01T10:00", now)).toMatch(/10 years/);
  });
  it("accounts", () => {
    expect(usernameError("ali")).toBeNull();
    expect(usernameError("Ali Hassan")).not.toBeNull();
    expect(passwordError("1234567")).not.toBeNull();
    expect(passwordError("12345678")).toBeNull();
  });
});
