import "server-only";

import { AI_QUOTA_LIMITS } from "@/lib/ai/quota-config.server";
import { CREDIT_PACKS, type CreditPack } from "@/lib/billing/credit-packs";
import {
  CREDIT_PACK_VALIDITY_MONTHS,
  PRO_PLAN_PRICE,
} from "@/lib/billing/plan-pricing";

export type MarketingCreditPack = Readonly<{
  id: CreditPack;
  actions: number;
  price: string;
  bestValue: boolean;
}>;

export type MarketingPricing = Readonly<{
  freeActions: number;
  freeSuggestionsDaily: number;
  proActions: number;
  proPrice: string;
  packs: readonly MarketingCreditPack[];
  packValidityMonths: number;
  lowestPackPrice: string;
}>;

/**
 * Plain, serialisable pricing facts for the public homepage and /pricing.
 * Every number comes from the same config the quota and checkout code use.
 */
export function getMarketingPricing(): MarketingPricing {
  const packIds = Object.keys(CREDIT_PACKS) as CreditPack[];
  const sorted = packIds
    .map((id) => ({ id, ...CREDIT_PACKS[id] }))
    .sort((a, b) => a.priceInCents - b.priceInCents);
  const bestValueId = [...sorted].sort(
    (a, b) => a.priceInCents / a.actions - b.priceInCents / b.actions
  )[0]?.id;

  return {
    freeActions: AI_QUOTA_LIMITS.freeLifetime,
    freeSuggestionsDaily: AI_QUOTA_LIMITS.freeSuggestionsDaily,
    proActions: AI_QUOTA_LIMITS.proMonthly,
    proPrice: PRO_PLAN_PRICE,
    packs: sorted.map((pack) => ({
      id: pack.id,
      actions: pack.actions,
      price: pack.price,
      bestValue: pack.id === bestValueId,
    })),
    packValidityMonths: CREDIT_PACK_VALIDITY_MONTHS,
    lowestPackPrice: sorted[0]?.price ?? "",
  };
}
