import "server-only";

import { getCanonicalAppOrigin } from "@/lib/http/app-origin.server";

export function getCreemReturnUrl(requestOrigin: string): string {
  return new URL("/dashboard?checkout=success", getCanonicalAppOrigin(requestOrigin)).href;
}
