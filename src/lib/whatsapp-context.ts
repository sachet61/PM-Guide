/**
 * Browser- and server-safe helpers for storing and reading the auto-generated
 * WhatsApp daily context block inside `pm_daily_summaries` without ever
 * overwriting the PM's own hand-typed notes.
 */
export const WA_CONTEXT_START = '--- WhatsApp Daily Context ---';
export const WA_CONTEXT_END = '--- End WhatsApp Context ---';

/**
 * Formats an ISO timestamp or Date as YYYY-MM-DD in the given IANA timezone
 * (defaults to Nepal Time Asia/Kathmandu). Returns '' if input cannot be parsed.
 */
export function formatDateInTimeZone(
  isoOrDate: string | Date,
  timeZone = 'Asia/Kathmandu'
): string {
  const dt = isoOrDate instanceof Date ? isoOrDate : new Date(isoOrDate);
  if (Number.isNaN(dt.getTime())) return '';
  try {
    return new Intl.DateTimeFormat('en-CA', {
      timeZone,
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
    }).format(dt);
  } catch {
    return dt.toISOString().slice(0, 10);
  }
}

export function shiftIsoDate(dateISO: string, deltaDays: number): string {
  const parts = dateISO.split('-').map(Number);
  if (parts.length !== 3 || parts.some(Number.isNaN)) return dateISO;
  const dt = new Date(Date.UTC(parts[0], parts[1] - 1, parts[2] + deltaDays));
  return dt.toISOString().slice(0, 10);
}

export function extractManagedContextBlock(rawText: string | null | undefined): string {
  if (!rawText) return '';
  const startIdx = rawText.indexOf(WA_CONTEXT_START);
  if (startIdx === -1) return '';
  const contentStart = startIdx + WA_CONTEXT_START.length;
  const endIdx = rawText.indexOf(WA_CONTEXT_END, contentStart);
  if (endIdx === -1) return rawText.slice(contentStart).trim();
  return rawText.slice(contentStart, endIdx).trim();
}

export function upsertManagedContextBlock(
  existingText: string | null | undefined,
  newContextBody: string
): string {
  const cleanBody = newContextBody.trim();
  const base = existingText ?? '';
  if (!cleanBody) return base;

  const managedBlock = `${WA_CONTEXT_START}\n${cleanBody}\n${WA_CONTEXT_END}`;
  const startIdx = base.indexOf(WA_CONTEXT_START);

  if (startIdx !== -1) {
    const endIdx = base.indexOf(WA_CONTEXT_END, startIdx + WA_CONTEXT_START.length);
    const before = base.slice(0, startIdx).trimEnd();
    const after =
      endIdx !== -1 ? base.slice(endIdx + WA_CONTEXT_END.length).trimStart() : '';
    return [before, managedBlock, after].filter(Boolean).join('\n\n');
  }

  const trimmedBase = base.trim();
  return trimmedBase ? `${trimmedBase}\n\n${managedBlock}` : managedBlock;
}

export const SELF_SENDER_PREFIX = 'YOU: ';

export function isSelfWhatsappSender(sender: string | null | undefined): boolean {
  if (!sender) return false;
  return /^you:\s*/i.test(sender.trim());
}

export function stripSelfWhatsappPrefix(sender: string | null | undefined): string {
  if (!sender) return '';
  return sender.trim().replace(/^you:\s*/i, '');
}

export function formatSelfWhatsappSender(sender: string): string {
  const clean = stripSelfWhatsappPrefix(sender);
  return clean ? `${SELF_SENDER_PREFIX}${clean}` : `${SELF_SENDER_PREFIX}My WhatsApp`;
}

export const WA_CONTACT_ROLES = [
  'Me (PM)',
  'CEO / Director',
  'Engineer',
  'Office / ERP',
  'Vendor / Supplier',
  'Client',
  'Other',
] as const;

export type WhatsappContactRole = (typeof WA_CONTACT_ROLES)[number];

export interface WhatsappContactRule {
  id: string;
  matchName: string;
  displayName: string;
  role: WhatsappContactRole;
}

export const DEFAULT_WA_CONTACTS: WhatsappContactRule[] = [
  { id: 'me-sachet', matchName: 'sachet', displayName: 'Sachet', role: 'Me (PM)' },
  { id: 'eng-prabin', matchName: 'prabin', displayName: 'Prabin R.', role: 'Engineer' },
  { id: 'eng-rojal', matchName: 'rojal', displayName: 'Rojal', role: 'Engineer' },
  { id: 'eng-basu', matchName: 'basu', displayName: 'Basu', role: 'Engineer' },
  { id: 'eng-milan', matchName: 'milan', displayName: 'Milan', role: 'Engineer' },
  { id: 'ceo-simon', matchName: 'simon', displayName: 'Simon', role: 'CEO / Director' },
];

function findRuleInText(
  text: string,
  contacts: WhatsappContactRule[]
): WhatsappContactRule | null {
  const haystack = text.trim().toLowerCase();
  if (!haystack) return null;
  let firstMatch: WhatsappContactRule | null = null;
  for (const rule of contacts) {
    const needle = rule.matchName.trim().toLowerCase();
    if (!needle || !haystack.includes(needle)) continue;
    if (rule.role === 'Me (PM)') return rule;
    if (!firstMatch) firstMatch = rule;
  }
  return firstMatch;
}

/**
 * Matches a WhatsApp notification against user-configured contact/role rules.
 * Prioritizes the actual speaker segment (after the last colon in Android
 * group titles like "JCG-Internal – Milan (3 messages): Sachet", then the
 * leading "Name:" prefix in message text) so mentioning another person in a
 * sentence does not misattribute who sent the message.
 */
export function matchWhatsappContact(
  input: {
    sender?: string | null;
    groupName?: string | null;
    messageText?: string | null;
  },
  contacts: WhatsappContactRule[]
): WhatsappContactRule | null {
  if (!Array.isArray(contacts) || contacts.length === 0) return null;
  const cleanSender = stripSelfWhatsappPrefix(input.sender);
  const cleanGroup = (input.groupName ?? '').trim();
  const cleanText = (input.messageText ?? '').trim();

  // 1. If Android packed "Group Title: Speaker Name" into sender, test Speaker Name first
  const lastColonIdx = cleanSender.lastIndexOf(':');
  if (lastColonIdx !== -1 && lastColonIdx < cleanSender.length - 1) {
    const trailingSpeaker = cleanSender.slice(lastColonIdx + 1).trim();
    const speakerMatch = findRuleInText(trailingSpeaker, contacts);
    if (speakerMatch) return speakerMatch;
  }

  // 2. Leading "Name: message" speaker line inside Android WhatsApp text
  const leadingMatch = /^([^\n:]{1,60}):\s/.exec(cleanText);
  if (leadingMatch?.[1]) {
    const msgSpeakerMatch = findRuleInText(leadingMatch[1], contacts);
    if (msgSpeakerMatch) return msgSpeakerMatch;
  }

  // 3. Full sender field (single chats or group title containing engineer name)
  const senderMatch = findRuleInText(cleanSender, contacts);
  if (senderMatch) return senderMatch;

  // 4. Group name fallback
  return findRuleInText(cleanGroup, contacts);
}

