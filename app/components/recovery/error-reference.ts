/**
 * The only detail an error screen shows is Next.js's server error digest: an
 * opaque hash that support can match in server logs. Error messages are never
 * shown, because they can contain internal details.
 */
export function errorReference(error: unknown): string | undefined {
  if (typeof error === "object" && error !== null && "digest" in error && typeof error.digest === "string") {
    const digest = error.digest.trim();
    if (/^[A-Za-z0-9_-]{1,64}$/.test(digest)) return `Reference ${digest}`;
  }
  return undefined;
}
