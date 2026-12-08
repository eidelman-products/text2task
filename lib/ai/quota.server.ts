import "server-only";

import { randomUUID } from "node:crypto";
import { NextResponse } from "next/server";
import { z } from "zod";
import { AI_QUOTA_LIMITS, AI_TIMING_MS } from "@/lib/ai/quota-config.server";
import type { AiProviderContext, AiProviderUsage } from "@/lib/ai/provider-usage.server";
import { supabaseAdmin } from "@/lib/supabase/admin";
import { ensureUser } from "@/lib/supabase/ensureUser";

type AiAction =
  | "extract_text" | "extract_image"
  | "analyze_text" | "analyze_image" | "analyze_share_message"
  | "suggest_task" | "suggest_batch";

const planSchema = z.enum(["free", "pro"]);
const quotaLimitSchema = z.object({
  status: z.literal("limited"),
  plan: planSchema,
  bucket: z.enum(["free_lifetime", "free_suggestions_daily", "pro_daily", "pro_monthly"]),
  used: z.number().int().nonnegative(),
  limit: z.number().int().positive(),
  remaining: z.number().int().nonnegative(),
});
const reservationSchema = z.discriminatedUnion("status", [
  z.object({ status: z.literal("admitted"), id: z.uuid() }),
  z.object({ status: z.literal("missing_user") }),
  z.object({ status: z.literal("reserved") }),
  z.object({ status: z.literal("confirmed") }),
  quotaLimitSchema,
]);
const settlementSchema = z.object({
  status: z.literal("confirmed"),
  plan: planSchema,
  extract_count: z.number().int().nonnegative(),
  first_extract: z.boolean(),
});

class AiQuotaLimitError extends Error {
  constructor(readonly quota: z.infer<typeof quotaLimitSchema>) {
    super("AI quota reached");
  }
}

class AiRequestError extends Error {
  constructor(message: string, readonly status: 400 | 409) {
    super(message);
  }
}

export function readAiRequestId(request: Request): string {
  const key = request.headers.get("Idempotency-Key");
  if (key === null) return randomUUID();
  if (!z.uuidv4().safeParse(key).success) {
    throw new AiRequestError("Idempotency-Key must be a UUID v4.", 400);
  }
  return key;
}

export function aiQuotaErrorResponse(error: unknown, headers?: HeadersInit) {
  if (error instanceof AiRequestError) {
    return NextResponse.json({ success: false, code: error.status === 400 ? "INVALID_AI_REQUEST" : "AI_REQUEST_CONFLICT", error: error.message }, { status: error.status, headers });
  }
  if (!(error instanceof AiQuotaLimitError)) return null;

  const { plan, bucket, used, limit, remaining } = error.quota;
  if (bucket === "pro_daily") {
    return NextResponse.json({
      success: false,
      error: "AI_DAILY_LIMIT_REACHED",
      message: "AI is temporarily unavailable for your account. Please try again tomorrow.",
      plan,
      upgrade_required: false,
    }, { status: 402, headers });
  }

  const messages = {
    free_lifetime: "You’ve used your Free AI allowance. Add a credit pack or upgrade to Pro to continue.",
    free_suggestions_daily: "You’ve reached today’s Free task suggestion limit. Try again tomorrow or upgrade to Pro.",
    pro_monthly: "You’ve used your AI allowance for this billing period. Add a credit pack to continue, or wait for it to renew.",
  };
  return NextResponse.json({
    success: false,
    error: plan === "free" ? "FREE_EXTRACT_LIMIT_REACHED" : "AI_MONTHLY_LIMIT_REACHED",
    message: messages[bucket],
    plan,
    extract_count: used,
    extract_limit: limit,
    remaining_extracts: remaining,
    upgrade_required: plan === "free",
    credit_packs_available: bucket !== "free_suggestions_daily",
  }, { status: 402, headers });
}

type AiActionRequest = {
  userId: string;
  email?: string | null;
  requestId: string;
  action: AiAction;
  units?: number;
  signal?: AbortSignal;
};

async function reserveAiAction({ userId, email, requestId, action, units = 1 }: AiActionRequest) {
  async function reserve() {
    const { data, error } = await supabaseAdmin.rpc("reserve_ai_action", {
      p_user_id: userId,
      p_action: action,
      p_request_id: requestId,
      p_units: units,
      p_free_lifetime_limit: AI_QUOTA_LIMITS.freeLifetime,
      p_free_suggestions_daily_limit: AI_QUOTA_LIMITS.freeSuggestionsDaily,
      p_pro_daily_limit: AI_QUOTA_LIMITS.proDaily,
      p_pro_monthly_limit: AI_QUOTA_LIMITS.proMonthly,
      p_lease_ms: AI_TIMING_MS.reservationLease,
    });
    if (error) throw new Error("Could not reserve AI usage");
    return reservationSchema.parse(data);
  }

  let reservation = await reserve();
  if (reservation.status === "missing_user" && email) {
    await ensureUser({ id: userId, email });
    reservation = await reserve();
  }
  switch (reservation.status) {
    case "admitted":
      return reservation.id;
    case "limited":
      throw new AiQuotaLimitError(reservation);
    case "reserved":
      throw new AiRequestError("This AI request is still running. Try again shortly.", 409);
    case "confirmed":
      throw new AiRequestError("This AI request already completed. Start a new request to run it again.", 409);
    default:
      throw new Error("AI usage profile is unavailable");
  }
}

async function finishAiAction(userId: string, id: string, success: boolean, calls: AiProviderUsage[]) {
  // A lost response can be retried against the same reservation without changing the charge.
  for (let attempt = 0; attempt < 2; attempt++) {
    try {
      const { data, error } = await supabaseAdmin.rpc("finish_ai_action", {
        p_user_id: userId,
        p_id: id,
        p_success: success,
        p_provider_calls: calls,
      });
      if (!error) return success ? settlementSchema.parse(data) : null;
    } catch {
      // Retry a transport failure or an unrecognized response once.
    }
  }
  if (success) throw new Error("Could not confirm AI usage");
  console.warn("Could not release AI usage. The reservation will expire.");
  return null;
}

export async function runAiAction<T>(
  request: AiActionRequest,
  run: (provider: AiProviderContext) => Promise<T>,
  succeeded?: (result: T) => boolean,
) {
  const timeout = AbortSignal.timeout(AI_TIMING_MS.operationTimeout);
  const signal = request.signal ? AbortSignal.any([timeout, request.signal]) : timeout;
  signal.throwIfAborted();
  const calls: AiProviderUsage[] = [];
  const provider: AiProviderContext = { signal, recordUsage: (usage) => { calls.push(usage); } };
  const id = await reserveAiAction(request);
  let result: T;
  let success: boolean;
  try {
    signal.throwIfAborted();
    result = await run(provider);
    signal.throwIfAborted();
    success = succeeded?.(result) ?? true;
  } catch (error) {
    await finishAiAction(request.userId, id, false, calls);
    throw error;
  }
  const usage = await finishAiAction(request.userId, id, success, calls);
  return { result, usage };
}

export function extractUsageResponse(usage: z.infer<typeof settlementSchema> | null) {
  if (!usage) throw new Error("Missing confirmed extraction usage");
  const limit = usage.plan === "free" ? AI_QUOTA_LIMITS.freeLifetime : null;
  return {
    plan: usage.plan,
    extract_count: usage.extract_count,
    extract_limit: limit,
    remaining_extracts: limit === null ? null : Math.max(limit - usage.extract_count, 0),
  };
}
