"use client";

import { Dialog } from "./ui/dialog";
import { Button } from "./ui/primitives";
import { useState } from "react";
import CreditPackButtons from "@/app/components/credit-pack-buttons";
import type { AiQuotaNotice } from "@/lib/ai/usage-summary";
import { trackBeginCheckout } from "@/lib/analytics/events";

type Props = {
  notice: AiQuotaNotice | null;
  onClose: () => void;
};

export default function UpgradeModal({ notice, onClose }: Props) {
  const [isCheckoutLoading, setIsCheckoutLoading] = useState(false);
  const [errorMessage, setErrorMessage] = useState("");

  async function handleUpgrade() {
    if (isCheckoutLoading) return;

    try {
      setIsCheckoutLoading(true);
      setErrorMessage("");

      const res = await fetch("/api/creem/checkout", {
        method: "POST",
      });

      const data = await res.json();

      if (!res.ok) {
        throw new Error(data?.error || "Failed to start checkout");
      }

      if (data?.url) {
        trackBeginCheckout();
        window.location.href = data.url;
        return;
      }

      throw new Error("Checkout URL missing");
    } catch (error) {
      console.error(error);
      setErrorMessage("Could not open checkout. Please try again.");
      setIsCheckoutLoading(false);
    }
  }

  function handleClose() {
    if (isCheckoutLoading) return;

    setErrorMessage("");
    onClose();
  }

  if (!notice) return null;

  return (
    <Dialog open className="tt-upgrade-dialog" title={notice.canBuyCredits ? "You’re out of AI actions" : "You’ve reached today’s suggestion limit"}
      description={notice.message} onClose={handleClose} closeDisabled={isCheckoutLoading}
      closeLabel="Close upgrade dialog"
      footer={<>
        <Button variant={notice.canUpgrade || notice.canBuyCredits ? "secondary" : "primary"}
          onClick={handleClose} disabled={isCheckoutLoading}>Close</Button>
        {notice.canUpgrade && <Button loading={isCheckoutLoading} onClick={handleUpgrade}>
          {isCheckoutLoading ? "Opening checkout..." : "Upgrade to Pro"}
        </Button>}
      </>}>
      {notice.canBuyCredits && <CreditPackButtons primaryPack={notice.canUpgrade ? undefined : "credits_100"} />}
      {notice.canUpgrade && <p style={{ marginTop: 12, color: "var(--tt-text-2)", fontSize: 14 }}>
        Pro includes 300 AI actions per billing period for $12.90/month.
      </p>}
      {errorMessage && <p role="alert" className="tt-field-error">{errorMessage}</p>}
    </Dialog>
  );
}
