export function getAccountDisplayName(email?: string): string {
  return email?.split("@")[0]?.replace(/[._-]+/g, " ").trim() || "Account";
}
