import "server-only";
import { cookies } from "next/headers";
import { readHomepageDemoClaimCookie } from "./claim-identity.server";
import { readHomepageDemoClaimContinuationCookie } from "./claim-continuation-identity.server";

// A hint for showing the review action only. The save RPC remains authoritative.
export async function hasLocalDemoClaim() {
  const jar = await cookies();
  return readHomepageDemoClaimCookie(jar) !== null ||
    readHomepageDemoClaimContinuationCookie(jar).kind === "valid";
}
