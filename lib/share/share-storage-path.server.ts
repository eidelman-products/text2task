import "server-only";

const CONTROL_CHARACTERS = new RegExp("\\p{Cc}", "u");

export function isStoragePathOwnedBy(
  storagePath: unknown,
  userId: string,
): boolean {
  if (
    typeof storagePath !== "string" ||
    storagePath.startsWith("/") ||
    !storagePath.startsWith(`${userId}/`)
  ) {
    return false;
  }

  if (/\\|%(?:2e|2f|5c)/i.test(storagePath) || CONTROL_CHARACTERS.test(storagePath)) {
    return false;
  }

  return storagePath.split("/").every(
    (segment) => segment !== "" && segment !== "." && segment !== "..",
  );
}
