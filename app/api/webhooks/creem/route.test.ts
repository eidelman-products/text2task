import crypto from "crypto";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";
import { signCreditCheckout } from "@/lib/billing/credit-packs.server";

const rpcMock = vi.fn();
const schedulePaidConversionAnalyticsMock = vi.fn();

vi.mock("@/lib/supabase/admin", () => ({
  supabaseAdmin: {
    rpc: (...args: unknown[]) => rpcMock(...args),
  },
}));

vi.mock("@/lib/analytics/seo-funnel-events.server", () => ({
  schedulePaidConversionAnalytics: (...args: unknown[]) =>
    schedulePaidConversionAnalyticsMock(...args),
}));

const { POST } = await import("./route");

const SECRET = "webhook-secret";
const PRODUCT_ID = "prod_text2task";
const USER_ID = "11111111-1111-4111-8111-111111111111";
const OTHER_USER_ID = "22222222-2222-4222-8222-222222222222";

function signBody(body: string) {
  return crypto.createHmac("sha256", SECRET).update(body).digest("hex");
}

function buildPayload(eventType = "subscription.paid", eventId = "evt_1") {
  return {
    id: eventId,
    eventType,
    created_at: "2026-09-13T10:00:00.000Z",
    object: {
      id: "sub_1",
      updated_at: "2026-09-13T10:00:00.000Z",
      product: { id: PRODUCT_ID },
      customer: { id: "cust_1" },
      metadata: { user_id: USER_ID },
      status: "paid",
    },
  };
}

function buildRequest(payload: unknown, signature?: string) {
  const body = JSON.stringify(payload);

  return new NextRequest("http://localhost/api/webhooks/creem", {
    method: "POST",
    body,
    headers: {
      "creem-signature": signature ?? signBody(body),
      "content-type": "application/json",
    },
  });
}

beforeEach(() => {
  process.env.CREEM_WEBHOOK_SECRET = SECRET;
  process.env.CREEM_PRODUCT_ID = PRODUCT_ID;
  rpcMock.mockReset().mockResolvedValue({
    data: [
      {
        result_processing_status: "processed",
        result_reason_code: "creem_webhook_processed",
        result_resolved_user_id: USER_ID,
      },
    ],
    error: null,
  });
  schedulePaidConversionAnalyticsMock.mockReset().mockResolvedValue(undefined);
});

describe("POST /api/webhooks/creem - paid_conversion measurement", () => {
  it("emits paid_conversion only after a verified subscription.paid webhook is processed for a resolved user", async () => {
    const response = await POST(buildRequest(buildPayload()));

    expect(response.status).toBe(200);
    expect(rpcMock).toHaveBeenCalledWith(
      "process_creem_billing_event",
      expect.objectContaining({
        p_event: expect.objectContaining({
          p_event_type: "subscription.paid",
        p_action: "grant_pro",
          p_internal_user_id_candidate: USER_ID,
        }),
      })
    );
    expect(schedulePaidConversionAnalyticsMock).toHaveBeenCalledWith({
      userId: USER_ID,
      provider: "creem",
      eventType: "subscription.paid",
      processingStatus: "processed",
      reasonCode: "creem_webhook_processed",
      environment: null,
    });
  });

  it("does not emit paid_conversion for duplicate webhook deliveries", async () => {
    rpcMock.mockResolvedValueOnce({
      data: [
        {
          result_processing_status: "duplicate",
          result_reason_code: "creem_webhook_duplicate",
          result_resolved_user_id: USER_ID,
        },
      ],
      error: null,
    });

    const response = await POST(buildRequest(buildPayload()));

    expect(response.status).toBe(200);
    expect(schedulePaidConversionAnalyticsMock).toHaveBeenCalledWith(
      expect.objectContaining({
        processingStatus: "duplicate",
        reasonCode: "creem_webhook_duplicate",
      })
    );
  });

  it("does not process or emit paid_conversion for an invalid signature", async () => {
    const response = await POST(buildRequest(buildPayload(), "0".repeat(64)));

    expect(response.status).toBe(401);
    expect(rpcMock).not.toHaveBeenCalled();
    expect(schedulePaidConversionAnalyticsMock).not.toHaveBeenCalled();
  });

  it("passes non-conversion and unresolved-user events through without creating a false conversion", async () => {
    await POST(buildRequest(buildPayload("subscription.canceled")));

    rpcMock.mockResolvedValueOnce({
      data: [
        {
          result_processing_status: "pending_unmatched",
          result_reason_code: "creem_webhook_pending_review",
          result_resolved_user_id: null,
        },
      ],
      error: null,
    });
    await POST(buildRequest(buildPayload("subscription.paid")));

    expect(schedulePaidConversionAnalyticsMock).toHaveBeenCalledTimes(2);
    expect(schedulePaidConversionAnalyticsMock).toHaveBeenNthCalledWith(
      1,
      expect.objectContaining({ eventType: "subscription.canceled" })
    );
    expect(schedulePaidConversionAnalyticsMock).toHaveBeenNthCalledWith(
      2,
      expect.objectContaining({
        userId: null,
        processingStatus: "pending_unmatched",
      })
    );
  });

  it("handles a distinct later subscription.paid renewal for user A and a first subscription.paid for user B", async () => {
    await POST(buildRequest(buildPayload("subscription.paid", "evt_initial_a")));
    await POST(buildRequest(buildPayload("subscription.paid", "evt_renewal_a")));

    rpcMock.mockResolvedValueOnce({
      data: [
        {
          result_processing_status: "processed",
          result_reason_code: "creem_webhook_processed",
          result_resolved_user_id: OTHER_USER_ID,
        },
      ],
      error: null,
    });
    const userBPayload = buildPayload("subscription.paid", "evt_initial_b");
    userBPayload.object.metadata.user_id = OTHER_USER_ID;
    await POST(buildRequest(userBPayload));

    expect(schedulePaidConversionAnalyticsMock).toHaveBeenCalledTimes(3);
    expect(schedulePaidConversionAnalyticsMock).toHaveBeenNthCalledWith(
      1,
      expect.objectContaining({ userId: USER_ID })
    );
    expect(schedulePaidConversionAnalyticsMock).toHaveBeenNthCalledWith(
      2,
      expect.objectContaining({ userId: USER_ID })
    );
    expect(schedulePaidConversionAnalyticsMock).toHaveBeenNthCalledWith(
      3,
      expect.objectContaining({ userId: OTHER_USER_ID })
    );
  });

  it("keeps processed Creem webhook success from becoming a false retry when analytics fails", async () => {
    schedulePaidConversionAnalyticsMock.mockRejectedValueOnce(
      new Error("analytics unavailable")
    );

    const response = await POST(buildRequest(buildPayload()));
    const body = await response.json();

    expect(response.status).toBe(200);
    expect(body).toEqual({ received: true });
  });
});


describe("Creem credit packs", () => {
  const pack = "credits_100";
  const productId = "prod_pack100";
  const requestId = "99d23ed5-f463-410a-80f5-aba7b84df2aa";

  beforeEach(() => {
    process.env.CREEM_CREDITS_100_PRODUCT_ID = productId;
    process.env.CREEM_CREDITS_300_PRODUCT_ID = "prod_pack300";
  });

  function paid(eventId = "evt_credit_paid") {
    return {
      id: eventId, eventType: "checkout.completed", created_at: "2026-09-13T10:00:00Z",
      object: {
        id: "ch_credit", request_id: requestId, status: "completed", units: 1,
        product: { id: productId, billing_type: "onetime" },
        order: {
          id: "ord_credit", product: productId, status: "paid", type: "onetime",
          transaction: "tran_credit", currency: "USD", amount: 500, amount_paid: 545,
          created_at: "2026-09-13T09:57:00Z", updated_at: "2026-09-13T09:59:00Z",
        },
        metadata: {
          user_id: USER_ID,
          credit_pack: pack,
          credit_checkout_proof: signCreditCheckout({ userId: USER_ID, requestId, productId, pack }, SECRET),
        },
      },
    };
  }

  it("deduplicates paid delivery by passing stable provider references, including on manual resend", async () => {
    rpcMock.mockResolvedValueOnce({ data: "active" }).mockResolvedValueOnce({ data: "duplicate" });
    expect((await POST(buildRequest(paid()))).status).toBe(200);
    expect((await POST(buildRequest(paid("evt_resend")))).status).toBe(200);
    expect(rpcMock.mock.calls).toEqual(Array.from({ length: 2 }, () => ["finalize_creem_credit_checkout", {
      p_order_id: "ord_credit", p_checkout_id: "ch_credit", p_transaction_id: "tran_credit",
      p_request_id: requestId, p_mode: "prod", p_user_id: USER_ID, p_pack: pack, p_purchased_at: "2026-09-13T09:59:00.000Z",
    }]));
    expect(schedulePaidConversionAnalyticsMock).not.toHaveBeenCalled();
  });

  it.each(["unpaid", "recurring", "other account", "wrong price", "invalid signature"])(
    "does not grant credits for %s", async (variant) => {
      const payload = paid();
      if (variant === "unpaid") payload.object.order.status = "pending";
      if (variant === "recurring") payload.object.order.type = "recurring";
      if (variant === "other account") payload.object.metadata.user_id = OTHER_USER_ID;
      if (variant === "wrong price") payload.object.order.amount = 1;
      await POST(buildRequest(payload, variant === "invalid signature" ? "0".repeat(64) : undefined));
      expect(rpcMock).not.toHaveBeenCalled();
    }
  );

  it("routes a successful one-time refund by transaction/order to the credit RPC", async () => {
    rpcMock.mockResolvedValueOnce({ data: "refunded" });
    const response = await POST(buildRequest({
      id: "evt_credit_refund", eventType: "refund.created", created_at: "2026-09-14T10:00:00Z",
      object: { id: "ref_credit", status: "succeeded", transaction: { id: "tran_credit", type: "payment", order: "ord_credit" } },
    }));
    expect(response.status).toBe(200);
    expect(rpcMock).toHaveBeenCalledExactlyOnceWith("process_ai_credit_payment", {
      p_order_id: "ord_credit", p_checkout_id: null, p_transaction_id: "tran_credit", p_refund: true,
    });
    expect(schedulePaidConversionAnalyticsMock).not.toHaveBeenCalled();
  });
});
