import { randomUUID } from "node:crypto";
import { NextResponse } from "next/server";
import { z } from "zod";
import { deleteAccount, type AccountDeletionOperations, type DeletionResult } from "@/lib/account/delete-account";
import { cancelCreemSubscription } from "@/lib/billing/creem-subscription.server";
import { hasAllowedAppOrigin } from "@/lib/http/app-origin.server";
import { supabaseAdmin } from "@/lib/supabase/admin";
import { createClient } from "@/lib/supabase/server";

export const maxDuration = 60;

const confirmation = z.object({ confirmation: z.literal("DELETE") }).strict();
const claimSchema = z.union([
  z.object({ state: z.enum(["busy", "checkout_pending", "completed"]) }).strict(),
  z.object({
    state: z.literal("claimed"),
    subscriptionId: z.string().nullable(),
    customerId: z.string().nullable(),
    needsSubscription: z.boolean(),
    billingConfirmed: z.boolean(),
  }).strict(),
]);
const pathSchema = z.array(z.object({ name: z.string() }).strict()).max(100);

const failureMessages: Record<Exclude<DeletionResult, "completed">, string> = {
  busy: "A deletion request is already running. Try again shortly.",
  checkout_pending: "A billing checkout is still pending. Once it finishes or expires, try again.",
  billing_pending: "We could not verify that billing has ended. Try again before we delete your workspace.",
  retry: "Your deletion is paused. Try again to continue from the last completed step.",
};

function deletionOperations(owner: string): AccountDeletionOperations {
  const parameters = { p_owner: owner, p_lease: randomUUID() };
  return {
    async claim() {
      const { data, error } = await supabaseAdmin.rpc("claim_account_deletion", parameters);
      if (error) throw new Error("Deletion claim failed");
      return claimSchema.parse(data);
    },
    cancelSubscription: cancelCreemSubscription,
    async confirmBilling(subscriptionId) {
      const { data, error } = await supabaseAdmin.rpc("confirm_account_deletion_billing", {
        ...parameters, p_subscription: subscriptionId,
      });
      if (error || data !== true) throw new Error("Deletion billing confirmation failed");
    },
    async listObjects() {
      const { data, error } = await supabaseAdmin.rpc("list_account_deletion_objects", parameters);
      if (error) throw new Error("Deletion storage lookup failed");
      return pathSchema.parse(data).map(({ name }) => {
        if (!name.startsWith(owner + "/") || name.split("/").some((part) => !part || part === "." || part === "..")) {
          throw new Error("Deletion storage path is outside the owner prefix");
        }
        return name;
      });
    },
    async removeObjects(names) {
      const { error } = await supabaseAdmin.storage.from("task-resources").remove(names);
      if (error) throw new Error("Deletion storage removal failed");
    },
    async finish() {
      const { data, error } = await supabaseAdmin.rpc("finish_account_deletion", parameters);
      if (error) throw new Error("Deletion finalization failed");
      return data === true;
    },
    async release() {
      await supabaseAdmin.rpc("release_account_deletion", parameters);
    },
  };
}

export async function POST(request: Request) {
  if (!hasAllowedAppOrigin(request.headers.get("origin"))) {
    return NextResponse.json({ error: "Invalid request origin." }, { status: 403 });
  }
  const supabase = await createClient();
  const { data: { user }, error: authError } = await supabase.auth.getUser();
  if (authError || !user) return NextResponse.json({ error: "Sign in to delete your account." }, { status: 401 });
  if (!confirmation.safeParse(await request.json().catch(() => null)).success) {
    return NextResponse.json({ error: "Type DELETE to confirm account deletion." }, { status: 400 });
  }

  let result: DeletionResult;
  try {
    const deadline = Date.now() + 43_000;
    result = await deleteAccount(deletionOperations(user.id), () => Date.now() < deadline);
  } catch {
    result = "retry";
  }
  if (result === "completed") {
    await supabase.auth.signOut({ scope: "local" }).catch(() => undefined);
    return NextResponse.json({ ok: true });
  }
  return NextResponse.json({ error: failureMessages[result] }, { status: result === "busy" || result === "checkout_pending" ? 409 : 503 });
}
