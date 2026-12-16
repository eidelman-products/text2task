import type { ExistingProjectUpdateContext } from "./project-update-types";

type Sender = { name: string | null; organization: string | null };

export type SenderDirectoryEntry = {
  clientId: string | null;
  organization: string | null;
  contacts: Array<string | null>;
  projectId: string | null;
  projectTitle: string | null;
};

export type SenderMismatch = Sender & {
  expectedOrganization: string | null;
  matchedClient: { name: string; projectTitle: string | null } | null;
};

export function normalizeIdentity(value: string) {
  return value.normalize("NFKD").toLowerCase().replace(/\p{M}/gu, "")
    .replace(/[^\p{L}\p{N}\s]/gu, " ").replace(/\s+/g, " ").trim();
}

const nameWord = "[\\p{Lu}\\p{Script=Hebrew}][\\p{L}\\p{M}'’\\-]*";
const person = `${nameWord}(?:[ \\t]+${nameWord}){0,2}`;
const boundary = "(?:^|[\\n.!?;,:])[ \\t]*(?:(?:[Hh]i|[Hh]ello|[Hh]ey|שלום|היי)[, \\t]+)?";
const introWords = "(?:[Ii]t['’]s|[Tt]his is|[Ii]['’]m)";
const personAndOrg = new RegExp(`${boundary}(?:${introWords}[ \\t]+)?(${person})[ \\t]+(?:(?:here|writing|calling|checking in)[ \\t]+)?(?:from|at)[ \\t]+([^\\n.!?,:;!?]{2,90})`, "gu");
const senderLabel = new RegExp(`(?:^|\\n)[ \\t]*(${person})(?:[ \\t]*\\|[ \\t]*|[ \\t]+/[ \\t]+)([^\\n.!?,:;!?]{2,90})`, "gu");
const nameHere = new RegExp(`${boundary}(${person})[ \\t]+(?:here|כאן)(?=\\s|[.!?,;:]|$)`, "gu");
const selfIntro = new RegExp(`${boundary}${introWords}[ \\t]+(${person})`, "gu");
const hebrewIntro = new RegExp(`${boundary}(?:זו|זה|כאן|מדבר(?:ת|/ת)?)[ \\t]+(${nameWord})`, "gu");
const signedName = new RegExp(`(?:^|[\\n.!?])[ \\t]*(?:[-–—][ \\t]*|(?:[Tt]hanks|[Rr]egards|[Cc]heers|תודה|בברכה)[, \\t]*\\r?\\n?[ \\t]*)(${person})[.!]?[ \\t]*(?=\\r?\\n|$)`, "gu");
const inlineSignature = new RegExp(`[–—][ \\t]*(${person})[.!]?[ \\t]*$`, "u");
const trailingSignature = new RegExp(`\\n[ \\t]*(${person})[.!]?[ \\t]*$`, "u");
const notAName = /^(?:there|everyone|team|urgent|great|important|possible|clear|time|thanks|thank you|hello|hi|please|today|tomorrow|sunday|monday|tuesday|wednesday|thursday|friday|saturday|היי|שלום|תודה)$/iu;

function includesIdentity(text: string, value: string) {
  return value.length > 1 && ` ${text} `.includes(` ${value} `);
}

export function detectProjectUpdateSender(hint: Sender | null | undefined, raw: string): Sender | null {
  const source = raw.split(/(?:^|\n)(?:-{2,}\s*(?:forwarded|original) message|On .+ wrote:)/iu)[0]
    .split(/\r?\n/).filter(line => !/^\s*>/u.test(line)).join("\n").trim();
  const normalized = normalizeIdentity(source);
  const grounded = (value: string | undefined | null) =>
    value && includesIdentity(normalized, normalizeIdentity(value)) && !notAName.test(value.trim()) ? value.trim() : null;
  const declaration = [...source.matchAll(personAndOrg), ...source.matchAll(senderLabel)]
    .sort((left, right) => left.index - right.index)[0];
  const intro = [...source.matchAll(nameHere), ...source.matchAll(selfIntro), ...source.matchAll(hebrewIntro)]
    .sort((left, right) => left.index - right.index)[0];
  const lastLines = source.split(/\r?\n/).slice(-3).join("\n");
  const signature = [...lastLines.matchAll(signedName)].at(-1);
  const shortSignoff = lastLines.match(trailingSignature)?.[1];
  const hintedName = grounded(hint?.name);
  const hintKey = hintedName ? normalizeIdentity(hintedName) : "";
  const selfIdentifiedHint = hintKey && source.split(/[\n.!?;,:]+/u).map(normalizeIdentity).some(line =>
    [`it s ${hintKey}`, `this is ${hintKey}`, `i m ${hintKey}`, `${hintKey} here`, `כאן ${hintKey}`]
      .some(intro => line === intro || line.startsWith(intro + " ")));
  const name = grounded(declaration?.[1]) ?? grounded(intro?.[1]) ?? grounded(signature?.[1]) ??
    grounded(lastLines.match(inlineSignature)?.[1]) ?? grounded(shortSignoff) ?? (selfIdentifiedHint ? hintedName : null);
  const declaredOrganization = grounded(declaration?.[2]
    .split(/\s+here\b|\s+\p{Extended_Pictographic}|\s+(?:I|We|Please)\s+/u)[0]);
  const hintedOrganization = grounded(hint?.organization);
  const organization = declaredOrganization && hintedOrganization &&
    includesIdentity(normalizeIdentity(declaredOrganization), normalizeIdentity(hintedOrganization))
    ? hintedOrganization : declaredOrganization;
  return name || organization ? { name, organization } : null;
}

function sameContact(left: string | null, right: string | null | undefined) {
  if (!left || !right) return false;
  const a = normalizeIdentity(left);
  const b = normalizeIdentity(right);
  return a === b || Boolean(a && b && a.split(" ")[0] === b.split(" ")[0] && (!a.includes(" ") || !b.includes(" ")));
}

export function matchProjectUpdateSender(sender: Sender | null, context: ExistingProjectUpdateContext,
  directory: readonly SenderDirectoryEntry[] = []): SenderMismatch | null {
  if (!sender) return null;
  const { name, organization } = sender;
  const expectedOrganization = context.client?.name ?? context.project.client_name;
  const organizationKey = organization ? normalizeIdentity(organization) : "";
  const nameKey = name ? normalizeIdentity(name) : "";
  const matchesOrganization = (value: string | null) => {
    const key = value ? normalizeIdentity(value) : "";
    return Boolean(key && (organization ? includesIdentity(organizationKey, key) : key === nameKey));
  };
  if ([context.client?.name ?? null, context.project.client_name].some(matchesOrganization)) return null;
  if (!organization && [context.project.contact_name, context.client?.contactName].some(contact => sameContact(name, contact))) return null;

  const other = directory.filter(entry => entry.projectId !== context.project.id &&
    (!entry.clientId || entry.clientId !== context.project.client_id) &&
    !(entry.organization && expectedOrganization && normalizeIdentity(entry.organization) === normalizeIdentity(expectedOrganization)));
  const byOrganization = other.filter(entry => matchesOrganization(entry.organization));
  const matches = organization || byOrganization.length ? byOrganization : other.filter(entry => entry.contacts.some(contact => sameContact(name, contact)));
  const organizations = new Set(matches.flatMap(entry => entry.organization ? [normalizeIdentity(entry.organization)] : []));
  const matched = organizations.size === 1 && (matches.find(entry => entry.projectTitle) ?? matches[0]);
  return {
    name: !organization && byOrganization.length ? null : name,
    organization: organization ?? (matched && byOrganization.length ? matched.organization : null),
    expectedOrganization,
    matchedClient: matched && matched.organization ? { name: matched.organization, projectTitle: matched.projectTitle } : null,
  };
}

export async function resolveProjectUpdateSenderReview(
  contextResult: { context: ExistingProjectUpdateContext; loadSenderDirectory?: () => Promise<SenderDirectoryEntry[]> },
  hint: Sender | null | undefined,
  source: string,
) {
  const sender = detectProjectUpdateSender(hint, source);
  const review = matchProjectUpdateSender(sender, contextResult.context);
  if (!review || !contextResult.loadSenderDirectory) return review;
  try {
    return matchProjectUpdateSender(sender, contextResult.context, await contextResult.loadSenderDirectory());
  } catch {
    return review;
  }
}
