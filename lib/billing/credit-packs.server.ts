import "server-only";

import { createHmac, timingSafeEqual } from "node:crypto";
import type { CreditPack } from "./credit-packs";

export function getCreditPackProductId(pack: CreditPack) {
  const smaller = process.env.CREEM_CREDITS_100_PRODUCT_ID?.trim();
  const larger = process.env.CREEM_CREDITS_300_PRODUCT_ID?.trim();
  const productId = pack === "credits_100" ? smaller : larger;
  if (!productId || !/^prod_[A-Za-z0-9_-]{1,160}$/.test(productId)
      || smaller === larger || productId === process.env.CREEM_PRODUCT_ID?.trim()) return null;
  return productId;
}

type CheckoutBinding = { userId: string; requestId: string; productId: string; pack: CreditPack };

export function signCreditCheckout(binding: CheckoutBinding, webhookSecret: string) {
  return createHmac("sha256", webhookSecret)
    .update(JSON.stringify(["text2task-credit-checkout-v1", binding.userId, binding.requestId, binding.productId, binding.pack]))
    .digest("hex");
}

export function matchesCreditCheckout(binding: CheckoutBinding, proof: unknown, webhookSecret: string) {
  return typeof proof === "string" && /^[a-f0-9]{64}$/.test(proof) &&
    timingSafeEqual(Buffer.from(proof, "hex"), Buffer.from(signCreditCheckout(binding, webhookSecret), "hex"));
}
