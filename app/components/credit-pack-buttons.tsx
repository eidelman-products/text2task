"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import { CREDIT_PACKS, type CreditPack } from "@/lib/billing/credit-packs";
import { getDashboardRoutedHref } from "@/lib/dashboard/workspace-navigation";
import { Button, Card } from "./ui/primitives";
import { notifyPaymentChanged } from "./dashboard/checkout-payment-status";



export default function CreditPackButtons({ bestValue = false, cards = false, primaryPack }: { bestValue?: boolean; cards?: boolean; primaryPack?: CreditPack } = {}) {
  const router = useRouter();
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
      if (response.ok && data && typeof data === "object" && "status" in data) {
        if (data.status === "pending") {
          if (cards) window.dispatchEvent(new Event("tt:check-credit-payment"));
          else router.push(getDashboardRoutedHref("billing") + "?credits=success");
          setBuying(null);
          return;
        }
        if (data.status === "confirmed") {
          notifyPaymentChanged();
          setBuying(null);
          return;
        }
      }
      if (!response.ok || !data || typeof data !== "object" || !("url" in data) || typeof data.url !== "string") {
        throw new Error("Credit checkout unavailable");
      }
      window.location.assign(data.url);
    } catch {
      setBuying(null);
      setError("Could not open checkout. Please try again.");
    }
  }

  return (
    <>
      <div className={cards ? "tt-billing-packs" : bestValue ? "tt-request-quota-packs" : "flex flex-wrap gap-2"}>
        {(["credits_100", "credits_300"] as const).map((pack) => {
          const featured = bestValue && pack === "credits_300";
          const label = `Buy ${CREDIT_PACKS[pack].actions} actions · ${CREDIT_PACKS[pack].price}`;
          const button = <Button
            variant={(cards && featured) || primaryPack === pack ? "primary" : "secondary"}
            loading={buying === pack}
            disabled={buying !== null}
            onClick={() => void buy(pack)}
            aria-label={cards && buying !== pack ? label : undefined}
          >
            {buying === pack ? "Opening checkout…" : cards ? "Buy" : label}
            {!cards && featured && <span className="tt-request-pack-best">Best value</span>}
          </Button>;
          return cards ? <Card className="tt-billing-pack" data-featured={featured || undefined} key={pack}>
            <div>
              <h3 className="tt-billing-pack-heading">
                {CREDIT_PACKS[pack].actions} actions
                {featured && <span className="tt-billing-pack-badge">Best value</span>}
              </h3>
              <strong>{CREDIT_PACKS[pack].price}</strong>
            </div>
            {button}
          </Card> : <div key={pack}>{button}</div>;
        })}
      </div>
      {error && <p role="alert">{error}</p>}
    </>
  );
}
