"use client";

import { useState } from "react";
import { CREDIT_PACKS, type CreditPack } from "@/lib/billing/credit-packs";

export default function CreditPackButtons() {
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
      window.location.assign(data.url);
    } catch {
      setBuying(null);
      setError("Could not open checkout. Please try again.");
    }
  }

  return (
    <>
      <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
        {(["credits_100", "credits_300"] as const).map((pack) => (
          <button
            key={pack}
            type="button"
            disabled={buying !== null}
            onClick={() => void buy(pack)}
            className="rounded-xl border border-indigo-200 bg-indigo-50 px-3 py-2 text-sm font-semibold text-indigo-800 disabled:opacity-60"
          >
            {buying === pack ? "Opening checkout…" : `Buy ${CREDIT_PACKS[pack].actions} actions — ${CREDIT_PACKS[pack].price}`}
          </button>
        ))}
      </div>
      {error && <p role="alert">{error}</p>}
    </>
  );
}
