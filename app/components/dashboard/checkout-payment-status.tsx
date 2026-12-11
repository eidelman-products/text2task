"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { Button } from "@/app/components/ui/primitives";

type Reference = { kind: "pro" | "credits"; checkoutId?: string; orderId?: string };
const recoveryKey = "tt-checkout-recovery";
const returnKeys = [
  "checkout", "credits", "checkout_status", "checkout_id", "order_id",
  "customer_id", "subscription_id", "product_id", "request_id", "signature",
];

export function notifyPaymentChanged() {
  window.dispatchEvent(new Event("tt:payment-changed"));
}

function readReference(): Reference | null {
  const url = new URL(window.location.href);
  const params = url.searchParams;
  const kind = params.get("credits") === "success" ? "credits"
    : params.get("checkout") === "success" || params.get("checkout_status") === "pending" ? "pro"
    : null;
  const checkoutId = params.get("checkout_id") ?? undefined;
  const orderId = params.get("order_id") ?? undefined;
  if (kind) {
    returnKeys.forEach(key => params.delete(key));
    window.history.replaceState(null, "", url);
    return { kind, checkoutId, orderId: checkoutId ? orderId : undefined };
  }
  try {
    const saved: unknown = JSON.parse(sessionStorage.getItem(recoveryKey) ?? "null");
    if (!saved || typeof saved !== "object" || !("kind" in saved) ||
      (saved.kind !== "pro" && saved.kind !== "credits")) return null;
    const checkoutId = "checkoutId" in saved && typeof saved.checkoutId === "string" ? saved.checkoutId : undefined;
    const orderId = "orderId" in saved && typeof saved.orderId === "string" ? saved.orderId : undefined;
    return { kind: saved.kind, checkoutId, orderId };
  } catch {
    return null;
  }
}

export function CheckoutPaymentStatus() {
  const reference = useRef<Reference | null>(null);
  const active = useRef<AbortController | null>(null);
  const [state, setState] = useState<"idle" | "checking" | "pending" | "confirmed" | "closed" | "rejected">("idle");

  const checkPayment = useCallback(async (next: Reference) => {
    reference.current = next;
    active.current?.abort();
    const controller = new AbortController();
    active.current = controller;
    try { sessionStorage.setItem(recoveryKey, JSON.stringify(next)); } catch { /* This tab can still retry. */ }
    setState("checking");

    try {
      const response = await fetch("/api/billing/confirm", {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify(next), cache: "no-store", signal: controller.signal,
      });
      const { status } = await response.json();
      if (controller.signal.aborted) return;
      if (status !== "confirmed" && status !== "closed" && status !== "rejected") {
        setState("pending");
        return;
      }
      try { sessionStorage.removeItem(recoveryKey); } catch { /* Storage may be disabled. */ }
      setState(status);
      if (status === "confirmed") notifyPaymentChanged();
    } catch {
      if (!controller.signal.aborted) setState("pending");
    }
  }, []);

  useEffect(() => {
    const start = window.setTimeout(() => {
      const saved = readReference();
      if (saved) void checkPayment(saved);
    }, 0);
    const retryPro = () => { void checkPayment({ kind: "pro" }); };
    const retryCredits = () => { void checkPayment({ kind: "credits" }); };
    window.addEventListener("tt:check-pro-payment", retryPro);
    window.addEventListener("tt:check-credit-payment", retryCredits);
    return () => {
      window.clearTimeout(start);
      active.current?.abort();
      window.removeEventListener("tt:check-pro-payment", retryPro);
      window.removeEventListener("tt:check-credit-payment", retryCredits);
    };
  }, [checkPayment]);

  if (state === "idle") return null;
  if (state === "checking" || state === "pending") {
    return <section className="tt-settings-card tt-payment-check" aria-labelledby="payment-check-title">
      <h2 id="payment-check-title" className="tt-heading tt-payment-check-title" role="status">
        <span className="tt-spinner" aria-hidden="true" />Checking your payment…
      </h2>
      <p className="tt-settings-text">This usually takes a few seconds. If it takes longer, you can check again. You won&apos;t be charged twice.</p>
      {state === "pending" && <Button variant="secondary" onClick={() => {
        if (reference.current) void checkPayment(reference.current);
      }}>Check again</Button>}
    </section>;
  }
  return <p className="tt-settings-notice" role="status" data-tone={state === "confirmed" ? "success" : undefined}>
    {state === "confirmed" ? "Payment confirmed." : state === "rejected" ? "We couldn’t verify this checkout for your account."
      : "There is no payment to confirm for this checkout."}
  </p>;
}
