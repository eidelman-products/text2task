const tones = ["blue", "violet", "slate", "sky", "indigo", "plum"] as const;

function getClientTone(name: string, clientId?: string | null) {
  const id = clientId?.trim().toLowerCase();
  if (!id && !name) return "slate";

  const key = id ? `id:${id}` : `name:${name.toLowerCase()}`;
  let hash = 0;
  for (const character of key) {
    hash = (Math.imul(hash, 31) + (character.codePointAt(0) ?? 0)) >>> 0;
  }
  return tones[hash % tones.length];
}

// Use alongside the visible client name, which already provides the accessible text.
export function ClientAvatar({ name, clientId }: { name?: string | null; clientId?: string | null }) {
  const normalizedName = name?.normalize("NFC").trim().replace(/\s+/g, " ") ?? "";
  const initials = normalizedName.toUpperCase().split(" ")
    .flatMap((word) => word.match(/\p{L}\p{M}*/u)?.[0] ?? [])
    .slice(0, 2)
    .join("");

  return (
    <span className="tt-client-avatar" data-tone={getClientTone(normalizedName, clientId)} aria-hidden="true">
      <bdi dir="auto">{initials || "–"}</bdi>
    </span>
  );
}
