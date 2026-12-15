import "server-only";
import { cookies } from "next/headers";
import { HOMEPAGE_DEMO_CLAIM_AUTH_INTENT } from "@/lib/auth/homepage-demo-auth-intent";
import { readHomepageDemoClaimCookie } from "./claim-identity.server";
import { readHomepageDemoClaimContinuationCookie } from "./claim-continuation-identity.server";

// Browser expiry limits these cookies. They route to review only. The save
// endpoints still verify the account and enforce database expiry and single use.
export function localDemoIntent(jar: Pick<Awaited<ReturnType<typeof cookies>>, "get">) {
  const present = readHomepageDemoClaimCookie(jar) !== null ||
    readHomepageDemoClaimContinuationCookie(jar).kind === "valid";
  return present ? HOMEPAGE_DEMO_CLAIM_AUTH_INTENT : null;
}

export async function hasLocalDemoClaim() {
  return localDemoIntent(await cookies()) !== null;
}
