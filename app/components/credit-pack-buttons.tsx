"use client";

import { useState } from "react";
import { CREDIT_PACKS, type CreditPack } from "@/lib/billing/credit-packs";
import { Button } from "./ui/primitives";

export const CREDIT_CHECKOUT_BALANCE = "tt-credit-checkout-balance";

export default function CreditPackButtons({ bestValue = false, balance }: { bestValue?: boolean; balance?: number } = {}) {
  const [buying, setBuying] = useState<CreditPack | null>(null);
  const [error, setError] = useState("");

  async function buy(pack: CreditPack) {
    if (buying) return;
    setBuying(pack);
    setError("");
    try {
      const response = await fetch("/api/billing/credits/checkout", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ pack }),
      });
      const data: unknown = await response.json();
      if (!response.ok || !data || typeof data !== "object" || !("url" in data) || typeof data.url !== "string") {
        throw new Error("Credit checkout unavailable");
      }
      if (balance !== undefined) {
        try { sessionStorage.setItem(CREDIT_CHECKOUT_BALANCE, String(balance)); } catch { /* Checkout can proceed without storage. */ }
      }
      window.location.assign(data.url);
    } catch {
      setBuying(null);
      setError("Could not open checkout. Please try again.");
    }
  }

  return (
    <>
      <div className={bestValue ? "tt-request-quota-packs" : "flex flex-wrap gap-2"}>
        {(["credits_100", "credits_300"] as const).map((pack) => (
          <Button
            key={pack}
            variant="secondary"
            loading={buying === pack}
            disabled={buying !== null}
            onClick={() => void buy(pack)}
          >
            {buying === pack ? "Opening checkout…" : `Buy ${CREDIT_PACKS[pack].actions} actions · ${CREDIT_PACKS[pack].price}`}
            {bestValue && pack === "credits_300" && <span className="tt-request-pack-best">Best value</span>}
          </Button>
        ))}
      </div>
      {error && <p role="alert">{error}</p>}
    </>
  );
}
