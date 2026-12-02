import "server-only";

export const AI_QUOTA_LIMITS: Readonly<{
  freeLifetime: number;
  freeSuggestionsDaily: number;
  proDaily: number;
  proMonthly: number | null;
}> = {
  freeLifetime: 30,
  freeSuggestionsDaily: 20,
  proDaily: 100,
  proMonthly: null,
};

export const AI_TIMING_MS = {
  providerTimeout: 45_000,
  // Start before admission and share this deadline across all calls in the operation.
  operationTimeout: 120_000,
  reservationLease: 180_000,
} as const;
