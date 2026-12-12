import { describe, expect, it } from "vitest";

import { AI_QUOTA_LIMITS } from "@/lib/ai/quota-config.server";
import { CREDIT_PACKS } from "@/lib/billing/credit-packs";
import { getMarketingPricing } from "@/lib/billing/marketing-pricing.server";
import { CREDIT_PACK_VALIDITY_MONTHS, PRO_PLAN_PRICE } from "@/lib/billing/plan-pricing";

describe("getMarketingPricing", () => {
  it("reads plan limits from the quota config", () => {
    const pricing = getMarketingPricing();

    expect(pricing.freeActions).toBe(AI_QUOTA_LIMITS.freeLifetime);
    expect(pricing.proActions).toBe(AI_QUOTA_LIMITS.proMonthly);
    expect(pricing.freeSuggestionsDaily).toBe(AI_QUOTA_LIMITS.freeSuggestionsDaily);
  });

  it("reads the Pro price and pack validity from the plan pricing module", () => {
    const pricing = getMarketingPricing();

    expect(pricing.proPrice).toBe(PRO_PLAN_PRICE);
    expect(pricing.packValidityMonths).toBe(CREDIT_PACK_VALIDITY_MONTHS);
  });

  it("lists every credit pack from the checkout config, cheapest first", () => {
    const pricing = getMarketingPricing();

    expect(pricing.packs.map((pack) => pack.id)).toEqual(["credits_100", "credits_300"]);
    for (const pack of pricing.packs) {
      expect(pack.actions).toBe(CREDIT_PACKS[pack.id].actions);
      expect(pack.price).toBe(CREDIT_PACKS[pack.id].price);
    }
    expect(pricing.lowestPackPrice).toBe(CREDIT_PACKS.credits_100.price);
  });

  it("marks only the pack with the lowest price per action as best value", () => {
    const best = getMarketingPricing().packs.filter((pack) => pack.bestValue);

    expect(best.map((pack) => pack.id)).toEqual(["credits_300"]);
  });
});
