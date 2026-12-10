import "server-only";

import { getCanonicalAppOrigin } from "@/lib/http/app-origin.server";

export function getCreemReturnUrl(requestOrigin: string, destination = "/dashboard/billing?checkout=success"): string {
  return new URL(destination, getCanonicalAppOrigin(requestOrigin)).href;
}
