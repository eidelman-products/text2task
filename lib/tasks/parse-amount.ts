export type ParseAmountResult = {
  rawText: string;
  amountValue: number | null;
  currencyCode: string | null;
  displayAmount: string | null;
  matched: boolean;
};

const SYMBOL_TO_CURRENCY: Record<string, string> = {
  $: "USD",
  "€": "EUR",
  "£": "GBP",
  "₪": "ILS",
};

const WORD_TO_CURRENCY: Record<string, string> = {
  usd: "USD",
  dollar: "USD",
  dollars: "USD",
  eur: "EUR",
  euro: "EUR",
  euros: "EUR",
  gbp: "GBP",
  pound: "GBP",
  pounds: "GBP",
  ils: "ILS",
  nis: "ILS",
  shekel: "ILS",
  shekels: "ILS",
  sheqel: "ILS",
  sheqels: "ILS",
  שקל: "ILS",
  שקלים: "ILS",
  'ש"ח': "ILS",
};

function knownCurrency(value: string) {
  const token = value.replace(/\p{Bidi_Control}/gu, "").replace(/[\u05F3\u05F4“”]/g, '"').trim().toLowerCase();
  if (Object.hasOwn(SYMBOL_TO_CURRENCY, token)) return SYMBOL_TO_CURRENCY[token];
  return Object.hasOwn(WORD_TO_CURRENCY, token) ? WORD_TO_CURRENCY[token] : null;
}

export function normalizeStoredCurrency(value: string | null | undefined) {
  const code = value?.replace(/\p{Bidi_Control}/gu, "").trim();
  if (!code) return null;
  return knownCurrency(code) ?? (/^[a-z]{3}$/i.test(code) ? code.toUpperCase() : null);
}

function normalizeWhitespace(value: string) {
  return value.replace(/\s+/g, " ").trim();
}

function normalizeNumberString(value: string) {
  return value.replace(/,/g, "").trim();
}

function parseNumericValue(value: string): number | null {
  const normalized = normalizeNumberString(value);
  if (!normalized) return null;

  const parsed = Number(normalized);
  return Number.isFinite(parsed) ? parsed : null;
}

function formatDisplayAmount(
  amountValue: number | null,
  currencyCode: string | null,
  fallbackText: string
) {
  if (amountValue === null) {
    return fallbackText || null;
  }

  const cleanNumber = Number.isInteger(amountValue)
    ? String(amountValue)
    : String(amountValue);

  return currencyCode ? `${cleanNumber} ${currencyCode}` : cleanNumber;
}

export function parseAmount(input?: string | number | null): ParseAmountResult {
  if (input === null || input === undefined) {
    return {
      rawText: "",
      amountValue: null,
      currencyCode: null,
      displayAmount: null,
      matched: false,
    };
  }

  if (typeof input === "number") {
    if (!Number.isFinite(input)) {
      return {
        rawText: "",
        amountValue: null,
        currencyCode: null,
        displayAmount: null,
        matched: false,
      };
    }

    return {
      rawText: String(input),
      amountValue: input,
      currencyCode: null,
      displayAmount: String(input),
      matched: true,
    };
  }

  const rawText = normalizeWhitespace(input);
  if (!rawText) {
    return {
      rawText: "",
      amountValue: null,
      currencyCode: null,
      displayAmount: null,
      matched: false,
    };
  }

  const text = rawText.replace(/\p{Bidi_Control}/gu, "").trim();
  const currencyBefore = text.match(/^([^\d]+?)\s*([\d,]+(?:\.\d+)?)$/);
  const currencyAfter = text.match(/^([\d,]+(?:\.\d+)?)\s*([^\d]+?)$/);
  const token = currencyBefore?.[1] ?? currencyAfter?.[2];
  const currencyCode = token ? knownCurrency(token) : null;
  if (currencyCode) {
    const amountValue = parseNumericValue(currencyBefore?.[2] ?? currencyAfter?.[1] ?? "");
    return {
      rawText,
      amountValue,
      currencyCode,
      displayAmount: formatDisplayAmount(amountValue, currencyCode, rawText),
      matched: amountValue !== null,
    };
  }

  // plain number: 300 / 1,500 / 2500.50
  const plainNumberMatch = text.match(/^[\d,]+(?:\.\d+)?$/);
  if (plainNumberMatch) {
    const amountValue = parseNumericValue(text);

    return {
      rawText,
      amountValue,
      currencyCode: null,
      displayAmount: formatDisplayAmount(amountValue, null, rawText),
      matched: amountValue !== null,
    };
  }

  return {
    rawText,
    amountValue: null,
    currencyCode: null,
    displayAmount: rawText,
    matched: false,
  };
}
