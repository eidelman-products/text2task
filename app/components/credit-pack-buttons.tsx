"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import { CREDIT_PACKS, type CreditPack } from "@/lib/billing/credit-packs";
import { Button, Card } from "./ui/primitives";
import { notifyPaymentChanged } from "./dashboard/checkout-payment-status";



export default function CreditPackButtons({ bestValue = false, cards = false }: { bestValue?: boolean; cards?: boolean } = {}) {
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
          else router.push("/dashboard/billing?credits=success");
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
          const button = <Button
            variant="secondary"
            loading={buying === pack}
            disabled={buying !== null}
            onClick={() => void buy(pack)}
          >
            {buying === pack ? "Opening checkout…" : `Buy ${CREDIT_PACKS[pack].actions} actions · ${CREDIT_PACKS[pack].price}`}
            {!cards && featured && <span className="tt-request-pack-best">Best value</span>}
          </Button>;
          return cards ? <Card className="tt-billing-pack" key={pack}>
            <div className="tt-billing-pack-heading">
              <h3 className="tt-heading">{CREDIT_PACKS[pack].actions} AI actions</h3>
              {featured && <span className="tt-billing-pack-badge">Best value</span>}
            </div>
            <strong>{CREDIT_PACKS[pack].price}</strong>
            {button}
          </Card> : <div key={pack}>{button}</div>;
        })}
      </div>
      {error && <p role="alert">{error}</p>}
    </>
  );
}
