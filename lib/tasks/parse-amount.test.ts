import { describe, expect, it } from "vitest";
import { normalizeStoredCurrency, parseAmount } from "./parse-amount";

describe("ILS budget aliases", () => {
  it.each(["₪4,800", "4,800 ₪", "ILS 4800", "4800 NIS", "4,800 שקל", "שקלים 4,800", "\u200f4,800 ש״ח"])(
    "recognizes %s",
    (value) => expect(parseAmount(value)).toMatchObject({ currencyCode: "ILS", amountValue: 4800, matched: true }),
  );

  it.each(["ils", "NIS", " ₪ ", "שקל", "ש״ח"])("normalizes the stored currency %s", (value) => {
    expect(normalizeStoredCurrency(value)).toBe("ILS");
  });

  it("preserves recognized non-ILS currencies and never assigns a currency to a bare number", () => {
    expect(normalizeStoredCurrency(" CAD ")).toBe("CAD");
    expect(parseAmount("£250")).toMatchObject({ amountValue: 250, currencyCode: "GBP" });
    expect(parseAmount("250")).toMatchObject({ amountValue: 250, currencyCode: null });
  });
});
