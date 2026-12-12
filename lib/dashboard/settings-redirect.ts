/**
 * Builds the destination for a retired dashboard URL that moved into
 * Settings. Every query parameter is carried over unchanged, in order and
 * with repeated keys kept, so Creem return URLs (checkout, credits,
 * checkout_id, order_id, signature, ...) reach the new billing route intact.
 */
export type LegacySearchParams = Record<string, string | string[] | undefined>;

export function settingsRedirectTarget(pathname: string, searchParams: LegacySearchParams): string {
  const query = new URLSearchParams();
  for (const [key, value] of Object.entries(searchParams)) {
    if (value === undefined) continue;
    for (const item of Array.isArray(value) ? value : [value]) query.append(key, item);
  }
  const serialized = query.toString();
  return serialized ? `${pathname}?${serialized}` : pathname;
}
