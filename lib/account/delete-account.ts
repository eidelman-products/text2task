export type DeletionClaim =
  | { state: "busy" | "checkout_pending" | "completed" }
  | { state: "claimed"; subscriptionId: string | null; customerId: string | null; needsSubscription: boolean; billingConfirmed: boolean };

export type DeletionResult = "completed" | "busy" | "checkout_pending" | "billing_pending" | "retry";

export type AccountDeletionOperations = {
  claim: () => Promise<DeletionClaim>;
  cancelSubscription: (subscriptionId: string, customerId: string | null) => Promise<void>;
  confirmBilling: (subscriptionId: string | null) => Promise<void>;
  listObjects: () => Promise<string[]>;
  removeObjects: (names: string[]) => Promise<void>;
  finish: () => Promise<boolean>;
  release: () => Promise<void>;
};

export async function deleteAccount(operations: AccountDeletionOperations, canContinue: () => boolean): Promise<DeletionResult> {
  const claim = await operations.claim();
  if (claim.state !== "claimed") return claim.state;
  let completed = false;
  try {
    if (!claim.billingConfirmed) {
      if (claim.needsSubscription) return "billing_pending";
      try {
        if (claim.subscriptionId) await operations.cancelSubscription(claim.subscriptionId, claim.customerId);
        await operations.confirmBilling(claim.subscriptionId);
      } catch {
        return "billing_pending";
      }
    }

    while (canContinue()) {
      const names = await operations.listObjects();
      if (names.length === 0) {
        completed = await operations.finish();
        return completed ? "completed" : "retry";
      }
      await operations.removeObjects(names);
    }
    return "retry";
  } catch {
    return "retry";
  } finally {
    if (!completed) {
      try { await operations.release(); } catch { /* A subsequent request can reclaim the expired lease. */ }
    }
  }
}
