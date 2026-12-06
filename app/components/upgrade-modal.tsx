"use client";

import { AnimatePresence, motion } from "framer-motion";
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
    <AnimatePresence>
      <div
        style={{
          position: "fixed",
          inset: 0,
          background: "rgba(15,23,42,0.42)",
          display: "flex",
          alignItems: "center",
          justifyContent: "center",
          zIndex: 9999,
          backdropFilter: "blur(4px)",
          padding: 20,
        }}
      >
        <motion.div
          role="dialog"
          aria-modal="true"
          aria-labelledby="ai-quota-title"
          initial={{ scale: 0.94, opacity: 0, y: 8 }}
          animate={{ scale: 1, opacity: 1, y: 0 }}
          exit={{ scale: 0.94, opacity: 0, y: 8 }}
          transition={{ duration: 0.2 }}
          style={{
            width: "100%",
            maxWidth: 460,
            background: "#ffffff",
            borderRadius: 22,
            padding: 24,
            boxShadow: "0 24px 70px rgba(15,23,42,0.24)",
            border: "1px solid rgba(226,232,240,0.95)",
          }}
        >
          <div style={{ display: "grid", gap: 10 }}>
            <div
              style={{
                width: 44,
                height: 44,
                borderRadius: 14,
                background:
                  "linear-gradient(135deg, rgba(99,102,241,0.14), rgba(79,70,229,0.08))",
                color: "#4f46e5",
                display: "grid",
                placeItems: "center",
                fontSize: 22,
                fontWeight: 900,
              }}
            >
              ⚡
            </div>

            <h2
              id="ai-quota-title"
              style={{
                fontSize: 22,
                fontWeight: 950,
                color: "#0f172a",
                margin: 0,
                letterSpacing: "-0.04em",
              }}
            >
              {notice.canBuyCredits ? "You’re out of AI actions" : "You’ve reached today’s suggestion limit"}
            </h2>

            <p
              style={{
                fontSize: 14,
                color: "#64748b",
                lineHeight: 1.65,
                margin: 0,
              }}
            >
              {notice.message}
            </p>

            {notice.canBuyCredits && <CreditPackButtons />}
            {notice.canUpgrade && <p style={{ margin: 0, color: "#475569" }}>
              Pro includes 300 AI actions per billing period for $12.90/month.
            </p>}
          </div>

          {errorMessage ? (
            <div
              role="alert"
              style={{
                marginTop: 16,
                borderRadius: 14,
                border: "1px solid rgba(248,113,113,0.34)",
                background: "rgba(254,242,242,0.9)",
                color: "#b91c1c",
                padding: "11px 13px",
                fontSize: 13,
                lineHeight: 1.45,
                fontWeight: 800,
              }}
            >
              {errorMessage}
            </div>
          ) : null}

          <div
            style={{
              display: "flex",
              gap: 10,
              justifyContent: "flex-end",
              marginTop: 22,
            }}
          >
            <button
              type="button"
              onClick={handleClose}
              disabled={isCheckoutLoading}
              style={{
                minHeight: 42,
                padding: "0 16px",
                borderRadius: 12,
                border: "1px solid rgba(203,213,225,0.96)",
                background: "#ffffff",
                color: "#334155",
                fontSize: 14,
                fontWeight: 800,
                cursor: isCheckoutLoading ? "not-allowed" : "pointer",
                opacity: isCheckoutLoading ? 0.65 : 1,
              }}
            >
              Close
            </button>

            {notice.canUpgrade && <button
              type="button"
              onClick={handleUpgrade}
              disabled={isCheckoutLoading}
              style={{
                minHeight: 42,
                padding: "0 18px",
                borderRadius: 12,
                border: "none",
                background: "linear-gradient(135deg, #6366f1, #4f46e5)",
                color: "#ffffff",
                fontSize: 14,
                fontWeight: 900,
                cursor: isCheckoutLoading ? "not-allowed" : "pointer",
                opacity: isCheckoutLoading ? 0.72 : 1,
                boxShadow: "0 12px 24px rgba(79,70,229,0.24)",
              }}
            >
              {isCheckoutLoading ? "Opening checkout..." : "Upgrade to Pro"}
            </button>}
          </div>
        </motion.div>
      </div>
    </AnimatePresence>
  );
}
