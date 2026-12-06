export const CREDIT_PACKS = {
  credits_100: { actions: 100, price: "$5", priceInCents: 500 },
  credits_300: { actions: 300, price: "$12", priceInCents: 1200 },
} as const;

export type CreditPack = keyof typeof CREDIT_PACKS;

export function isCreditPack(value: unknown): value is CreditPack {
  return value === "credits_100" || value === "credits_300";
}
