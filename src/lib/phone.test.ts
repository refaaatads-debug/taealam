import { describe, expect, it } from "vitest";
import { formatSaudiPhoneForAuth, formatSaudiPhoneForProfile, isUniqueViolation, saudiLocalDigits } from "./phone";

describe("saudiLocalDigits", () => {
  it("strips non-digits, leading zeros and a duplicated country code", () => {
    expect(saudiLocalDigits("+966 57 056 7341")).toBe("570567341");
    expect(saudiLocalDigits("966570567341")).toBe("570567341");
    expect(saudiLocalDigits("0570567341")).toBe("570567341");
    expect(saudiLocalDigits("570567341")).toBe("570567341");
    expect(saudiLocalDigits("00966570567341")).toBe("570567341");
  });

  it("returns empty for empty input", () => {
    expect(saudiLocalDigits("")).toBe("");
    expect(saudiLocalDigits("abc")).toBe("");
  });
});

describe("formatSaudiPhoneForAuth", () => {
  it("builds the +966 form without doubling the country code", () => {
    expect(formatSaudiPhoneForAuth("966570567341")).toBe("+966570567341");
    expect(formatSaudiPhoneForAuth("0570567341")).toBe("+966570567341");
  });
});

describe("formatSaudiPhoneForProfile", () => {
  it("builds the digits-only 966 form stored in profiles.phone", () => {
    expect(formatSaudiPhoneForProfile("+966 570567341")).toBe("966570567341");
    expect(formatSaudiPhoneForProfile("570567341")).toBe("966570567341");
    expect(formatSaudiPhoneForProfile("")).toBe("");
  });
});

describe("isUniqueViolation", () => {
  it("detects Postgres 23505 errors", () => {
    expect(isUniqueViolation({ code: "23505", message: "duplicate key" })).toBe(true);
    expect(isUniqueViolation({ code: "42501" })).toBe(false);
    expect(isUniqueViolation(null)).toBe(false);
  });
});
