/**
 * Browser- and server-safe helpers for storing and reading the auto-generated
 * WhatsApp daily context block inside `pm_daily_summaries` without ever
 * overwriting the PM's own hand-typed notes.
 */
export const WA_CONTEXT_START = '--- WhatsApp Daily Context ---';
export const WA_CONTEXT_END = '--- End WhatsApp Context ---';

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
