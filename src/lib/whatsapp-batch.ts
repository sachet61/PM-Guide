import crypto from 'node:crypto';
import {
  AI_RESPONSE_JSON_SCHEMA,
  sanitizeAiActions,
  type AiChatAction,
  type AiWorkspaceSnapshot,
} from './ai-actions.ts';
import { formatDateInTimeZone, formatSelfWhatsappSender } from './whatsapp-context.ts';
export { formatDateInTimeZone };

export const WA_DEFAULT_MODEL = 'gemini-3.5-flash-lite';
export const WA_ALLOWED_MODELS = new Set<string>([
  'gemini-3.5-flash-lite',
  'gemini-flash-lite-latest',
  'gemini-flash-latest',
  'gemini-helium',
  'gemini-4-hydrogen',
]);

export function getGenerationConfigForModel(
  model: string
): { thinking_level?: 'minimal' | 'low' } | undefined {
  if (model === 'gemini-3.5-flash-lite' || model === 'gemini-helium') {
    return { thinking_level: 'minimal' };
  }
  if (model === 'gemini-4-hydrogen') {
    return { thinking_level: 'low' };
  }
  // Omit thinking_level on dynamic -latest aliases so floating backends never 400
  return undefined;
}

export const WA_DEFAULT_INTERVAL_MINUTES = 10;
export const WA_MIN_INTERVAL_MINUTES = 5;
export const WA_MAX_INTERVAL_MINUTES = 120;
export const WA_MAX_BATCH_SIZE = 30;
export const WA_MAX_FAST_CHUNK_LITE = 10;
export const WA_MAX_FAST_CHUNK_HELIUM = 6;
export const WA_RETRY_SAFE_CHUNK = 3;
export const WA_FAST_CONTEXT_HISTORY = 35;
export const WA_MAX_CONTEXT_HISTORY = 60;
export const WA_MAX_MESSAGE_TEXT_LEN = 1200;
export const WA_MAX_SENDER_LEN = 160;
export const WA_MAX_GROUP_LEN = 160;
export const WA_DEDUPE_BUCKET_MS = 2 * 60 * 1000; // 2-minute dedupe window for Android notification retries
export const WA_MAX_ATTEMPTS = 3;

export type WhatsappPriority = 'High' | 'Normal' | 'Low';

export interface ValidatedWhatsappIngest {
  sender: string;
  groupName: string;
  messageText: string;
  receivedAt: string;
  dedupeKey: string;
  isSelf: boolean;
}

export interface PendingWhatsappRow {
  id: string;
  sender: string;
  group_name: string;
  message_text: string;
  received_at: string;
  attempts: number;
}

export interface ProcessedWhatsappResult {
  id: string;
  siteId: string | null;
  siteName: string;
  priority: WhatsappPriority;
  summary: string;
  watchOut: string;
  draftReply: string;
  actions: AiChatAction[];
}

export interface WhatsappDailyContext {
  daySummary: string;
  watchOuts: string;
  nextDayPriorities: string;
}

export function resolveCostEfficientModel(rawEnv?: string): string {
  const candidate = (rawEnv ?? '').trim();
  if (candidate && WA_ALLOWED_MODELS.has(candidate)) {
    return candidate;
  }
  return WA_DEFAULT_MODEL;
}

export function resolveBatchIntervalMinutes(rawEnv?: string): number {
  const parsed = Number((rawEnv ?? '').trim());
  if (!Number.isFinite(parsed) || parsed <= 0) {
    return WA_DEFAULT_INTERVAL_MINUTES;
  }
  return Math.min(
    WA_MAX_INTERVAL_MINUTES,
    Math.max(WA_MIN_INTERVAL_MINUTES, Math.round(parsed))
  );
}

/**
 * Checks whether enough time has elapsed since the previous Gemini batch run.
 * Preserves API rate limits even when triggered repeatedly by MacroDroid or manual clicks.
 */
export function evaluateBatchCooldown(
  lastProcessedAtISO: string | null | undefined,
  intervalMinutes: number,
  nowMs = Date.now()
): { allowed: boolean; waitSeconds: number; nextEligibleAt: string | null } {
  if (!lastProcessedAtISO) {
    return { allowed: true, waitSeconds: 0, nextEligibleAt: null };
  }
  const lastMs = Date.parse(lastProcessedAtISO);
  if (Number.isNaN(lastMs)) {
    return { allowed: true, waitSeconds: 0, nextEligibleAt: null };
  }
  const intervalMs = Math.max(1, intervalMinutes) * 60_000;
  const eligibleAtMs = lastMs + intervalMs;
  if (nowMs >= eligibleAtMs) {
    return { allowed: true, waitSeconds: 0, nextEligibleAt: null };
  }
  return {
    allowed: false,
    waitSeconds: Math.max(1, Math.ceil((eligibleAtMs - nowMs) / 1000)),
    nextEligibleAt: new Date(eligibleAtMs).toISOString(),
  };
}

/**
 * Selects a timeout-safe subset of pending messages (oldest first) for a single
 * synchronous serverless call so Vercel and cron-job.org (<30s HTTP timeout)
 * finish cleanly. Shrinks further to 3 rows if the oldest row already retried.
 */
export function selectNextBatchRows(
  pendingRows: PendingWhatsappRow[],
  configuredMax: number,
  model: string
): PendingWhatsappRow[] {
  if (pendingRows.length === 0) return [];
  const safeConfigured = Math.max(1, Math.round(configuredMax || WA_MAX_BATCH_SIZE));
  const isLiteModel =
    model === 'gemini-3.5-flash-lite' || model === 'gemini-flash-lite-latest';
  const modelCap = isLiteModel ? WA_MAX_FAST_CHUNK_LITE : WA_MAX_FAST_CHUNK_HELIUM;
  let chunkLimit = Math.min(safeConfigured, modelCap);
  if (pendingRows[0].attempts > 0) {
    chunkLimit = Math.min(chunkLimit, WA_RETRY_SAFE_CHUNK);
  }
  return pendingRows.slice(0, chunkLimit);
}

/**
 * Computes a deterministic deduplication key so Android notification retries
 * or duplicate triggers inside a 2-minute window never queue duplicate items.
 */
export function computeWhatsappDedupeKey(
  sender: string,
  groupName: string,
  messageText: string,
  receivedAtMs: number
): string {
  const bucket = Math.floor(receivedAtMs / WA_DEDUPE_BUCKET_MS);
  const normalized = [
    sender.trim().toLowerCase(),
    groupName.trim().toLowerCase(),
    messageText.trim().replace(/\s+/g, ' ').toLowerCase(),
    String(bucket),
  ].join('|');
  return crypto.createHash('sha256').update(normalized).digest('hex').slice(0, 40);
}

const UNEXPANDED_TOKEN_RE =
  /^(\{not_[a-z_]+\}|\[not_[a-z_]+\]|\[notification\]|\{notification\})$/i;

function cleanMagicTextField(value: unknown, maxLen: number): string {
  if (typeof value !== 'string') return '';
  const trimmed = value.trim().slice(0, maxLen);
  if (!trimmed || UNEXPANDED_TOKEN_RE.test(trimmed) || trimmed === '[]') return '';
  return trimmed;
}

function cleanTextLinesField(
  value: unknown,
  maxLen: number,
  filterNoise: boolean
): string {
  if (Array.isArray(value)) {
    const joined = value
      .filter((v): v is string => typeof v === 'string')
      .map((v) => v.trim())
      .filter(Boolean)
      .join('\n')
      .slice(0, maxLen);
    if (!joined) return '';
    return filterNoise && UNEXPANDED_TOKEN_RE.test(joined) ? '' : joined;
  }
  if (typeof value !== 'string') return '';
  return filterNoise ? cleanMagicTextField(value, maxLen) : value.trim().slice(0, maxLen);
}

const LOOSE_INGEST_KEYS = [
  'direction',
  'source',
  'isSelf',
  'sender',
  'groupName',
  'text',
  'bigText',
  'textLines',
  'receivedAt',
] as const;

function escapeControlCharsInsideJsonStrings(raw: string): string {
  let out = '';
  let inString = false;
  let escaped = false;
  for (let i = 0; i < raw.length; i++) {
    const ch = raw[i];
    if (escaped) {
      out += ch;
      escaped = false;
      continue;
    }
    if (inString) {
      if (ch === '\\') {
        out += ch;
        escaped = true;
      } else if (ch === '"') {
        out += ch;
        inString = false;
      } else if (ch === '\n') {
        out += '\\n';
      } else if (ch === '\r') {
        out += '\\r';
      } else if (ch === '\t') {
        out += '\\t';
      } else if (ch.charCodeAt(0) < 0x20) {
        out += ' ';
      } else {
        out += ch;
      }
    } else {
      if (ch === '"') {
        inString = true;
      }
      out += ch;
    }
  }
  return out;
}

function extractKnownJsonFieldsFallback(raw: string): Record<string, unknown> | null {
  const keyPattern = new RegExp(
    `"(?:${LOOSE_INGEST_KEYS.join('|')})"\\s*:\\s*"`,
    'g'
  );
  const matches: { key: string; valueStart: number; tokenStart: number }[] = [];
  let m: RegExpExecArray | null;
  while ((m = keyPattern.exec(raw)) !== null) {
    const keyMatch = /^"([^"]+)"/.exec(m[0]);
    if (keyMatch?.[1]) {
      matches.push({
        key: keyMatch[1],
        valueStart: m.index + m[0].length,
        tokenStart: m.index,
      });
    }
  }
  if (matches.length === 0) return null;

  const obj: Record<string, unknown> = {};
  for (let i = 0; i < matches.length; i++) {
    const cur = matches[i];
    const nextStart = i + 1 < matches.length ? matches[i + 1].tokenStart : raw.length;
    let slice = raw.slice(cur.valueStart, nextStart).trimEnd();
    if (i + 1 < matches.length) {
      slice = slice.replace(/",\s*$/, '');
    } else {
      slice = slice.replace(/"\s*,?\s*\}\s*$/, '');
    }
    obj[cur.key] = slice.replace(/\\n/g, '\n').replace(/\\"/g, '"');
  }
  return obj;
}

/**
 * Parses MacroDroid / HTTP ingest bodies defensively. MacroDroid substitutes
 * [not_text_big] and [not_text_lines] literally without JSON-escaping newlines
 * or quotes, so this handles valid JSON, raw-newline JSON, form-urlencoded
 * payloads, and unescaped-quote fallbacks without failing with 400.
 */
export function parseLooseWhatsappIngestBody(
  raw: unknown
): Record<string, unknown> | null {
  if (raw && typeof raw === 'object' && !Array.isArray(raw)) {
    return raw as Record<string, unknown>;
  }
  if (typeof raw !== 'string') return null;
  const trimmed = raw.trim();
  if (!trimmed) return null;

  try {
    const parsed = JSON.parse(trimmed);
    if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
      return parsed as Record<string, unknown>;
    }
  } catch {
    // fall through to newline / form recovery
  }

  if (trimmed.startsWith('{')) {
    try {
      const repaired = escapeControlCharsInsideJsonStrings(trimmed);
      const parsed = JSON.parse(repaired);
      if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
        return parsed as Record<string, unknown>;
      }
    } catch {
      const extracted = extractKnownJsonFieldsFallback(trimmed);
      if (extracted) return extracted;
    }
  }

  if (trimmed.includes('=')) {
    const params = new URLSearchParams(trimmed);
    const out: Record<string, unknown> = {};
    for (const [k, v] of params.entries()) {
      out[k] = v;
    }
    if (Object.keys(out).length > 0) return out;
  }

  return null;
}

/**
 * Rejects empty/collapsed Android summary notifications (e.g. "3 new messages")
 * and unexpanded MacroDroid placeholder tokens (e.g. "{not_text}"), preferring
 * expanded `textLines` / `bigText` over collapsed single-line `text`.
 */
export function validateWhatsappIngestPayload(
  raw: unknown,
  nowMs = Date.now(),
  options: { filterNoise?: boolean } = {}
): { ok: true; data: ValidatedWhatsappIngest } | { ok: false; error: string; ignored?: boolean } {
  const filterNoise = options.filterNoise !== false;
  const body = parseLooseWhatsappIngestBody(raw);
  if (!body) {
    return { ok: false, error: 'Invalid notification payload.' };
  }
  const cleanField = (val: unknown, maxLen: number) =>
    filterNoise
      ? cleanMagicTextField(val, maxLen)
      : typeof val === 'string'
        ? val.trim().slice(0, maxLen)
        : '';

  const rawSender = cleanField(body.sender, WA_MAX_SENDER_LEN);
  const groupName = cleanField(body.groupName, WA_MAX_GROUP_LEN);

  const rawDir =
    typeof body.direction === 'string' ? body.direction.trim().toLowerCase() : '';
  const rawSource =
    typeof body.source === 'string' ? body.source.trim().toLowerCase() : '';
  const isSelf =
    body.isSelf === true ||
    rawDir === 'sent' ||
    rawDir === 'outgoing' ||
    rawDir === 'self' ||
    rawSource === 'self' ||
    rawSource === 'my-whatsapp' ||
    rawSource === 'business-self';

  const sender = isSelf
    ? formatSelfWhatsappSender(rawSender).slice(0, WA_MAX_SENDER_LEN)
    : rawSender;

  const isCollapsedSummary = (val: string) =>
    /^\d+\s+new\s+messages?$/i.test(val) || /^checking for new messages/i.test(val);

  const primaryText = cleanField(body.text, WA_MAX_MESSAGE_TEXT_LEN);
  const bigText = cleanField(body.bigText, WA_MAX_MESSAGE_TEXT_LEN);
  const textLines = cleanTextLinesField(
    body.textLines,
    WA_MAX_MESSAGE_TEXT_LEN,
    filterNoise
  );

  // Pick the richest expanded notification text, never letting a collapsed
  // "3 new messages" line beat expanded `textLines` or `bigText`.
  const candidates = [textLines, bigText, primaryText].filter(Boolean);
  const nonSummaryCandidates = filterNoise
    ? candidates.filter((c) => !isCollapsedSummary(c))
    : candidates;
  const bestPool = nonSummaryCandidates.length > 0 ? nonSummaryCandidates : candidates;
  const messageText = bestPool.reduce(
    (best, cur) => (cur.length > best.length ? cur : best),
    ''
  );

  const rawTextAttempt =
    (typeof body.text === 'string' && body.text.trim()) ||
    (typeof body.bigText === 'string' && body.bigText.trim()) ||
    (typeof body.textLines === 'string' && body.textLines.trim()) ||
    '';

  if (!messageText) {
    if (filterNoise && rawTextAttempt && UNEXPANDED_TOKEN_RE.test(rawTextAttempt)) {
      return {
        ok: false,
        error:
          'Unexpanded MacroDroid placeholder received (use square brackets [not_text_big] / [not_text_lines] / [notification], not curly braces {not_text}).',
        ignored: true,
      };
    }
    return { ok: false, error: 'Notification text is required.' };
  }

  // Skip Android grouped-notification placeholders that carry zero actionable content
  if (
    filterNoise &&
    (/^\d+\s+new\s+messages?$/i.test(messageText) ||
      /^checking for new messages/i.test(messageText))
  ) {
    return { ok: false, error: 'Ignored grouped notification summary.', ignored: true };
  }

  let receivedAtMs = nowMs;
  if (typeof body.receivedAt === 'string' && body.receivedAt.trim()) {
    const parsed = Date.parse(body.receivedAt);
    if (!Number.isNaN(parsed)) {
      receivedAtMs = parsed;
    }
  }

  const dedupeKey = computeWhatsappDedupeKey(sender, groupName, messageText, receivedAtMs);

  return {
    ok: true,
    data: {
      sender,
      groupName,
      messageText,
      receivedAt: new Date(receivedAtMs).toISOString(),
      dedupeKey,
      isSelf,
    },
  };
}

/**
 * Compact JSON Schema for processing queued WhatsApp messages WITH full daily
 * stored message history and generating a rolling daily/next-day summary in
 * a SINGLE cost-efficient Gemini Flash Lite call.
 */
export const WA_BATCH_RESPONSE_SCHEMA = {
  type: 'object',
  properties: {
    items: {
      type: 'array',
      description: 'One analysis entry per pending input message ID.',
      items: {
        type: 'object',
        properties: {
          id: {
            type: 'string',
            description: 'Exact input message id.',
          },
          siteName: {
            type: 'string',
            description: 'Matched JCG site name from snapshot, or empty string if unclear.',
          },
          priority: {
            type: 'string',
            enum: ['High', 'Normal', 'Low'],
          },
          summary: {
            type: 'string',
            description: 'Concise 1-sentence summary (under 100 chars).',
          },
          watchOut: {
            type: 'string',
            description: 'Concrete risk/follow-up, or empty string if none.',
          },
          draftReply: {
            type: 'string',
            description: 'Short optional reply, empty string for Low/routine/PM_SELF.',
          },
          actions: AI_RESPONSE_JSON_SCHEMA.properties.actions,
        },
        required: ['id', 'priority', 'summary', 'actions'],
      },
    },
    dailyContext: {
      type: 'object',
      description:
        'Concise rolling context synthesized from stored history + current batch + carryover.',
      properties: {
        daySummary: {
          type: 'string',
          description: 'Compact bullets of today (under 400 chars).',
        },
        watchOuts: {
          type: 'string',
          description: 'Key unresolved risks/follow-ups (under 300 chars).',
        },
        nextDayPriorities: {
          type: 'string',
          description: 'Prioritized bullets for TOMORROW morning (under 400 chars).',
        },
      },
      required: ['daySummary', 'watchOuts', 'nextDayPriorities'],
    },
  },
  required: ['items', 'dailyContext'],
} as const;

/**
 * Sanitizes batched Gemini output against the real queued row IDs and known
 * site/routine/blocker snapshot before persisting to Supabase.
 */
export function sanitizeWhatsappBatchResults(
  rawParsed: unknown,
  pendingRows: PendingWhatsappRow[],
  snapshot: AiWorkspaceSnapshot
): ProcessedWhatsappResult[] {
  if (!rawParsed || typeof rawParsed !== 'object') return [];
  const rawItems = (rawParsed as Record<string, unknown>).items;
  if (!Array.isArray(rawItems)) return [];

  const pendingIds = new Set(pendingRows.map((r) => r.id));
  const results: ProcessedWhatsappResult[] = [];
  const seen = new Set<string>();

  for (const entry of rawItems) {
    if (!entry || typeof entry !== 'object') continue;
    const item = entry as Record<string, unknown>;
    const id = typeof item.id === 'string' ? item.id.trim() : '';
    if (!id || !pendingIds.has(id) || seen.has(id)) continue;
    seen.add(id);

    const rawSiteName =
      typeof item.siteName === 'string' ? item.siteName.trim().slice(0, 60) : '';
    const matchedSite = rawSiteName
      ? snapshot.sites.find((s) => s.name.toLowerCase() === rawSiteName.toLowerCase()) ??
        snapshot.sites.find((s) => s.name.toLowerCase().includes(rawSiteName.toLowerCase()))
      : undefined;

    const priority: WhatsappPriority =
      item.priority === 'High' || item.priority === 'Low' ? item.priority : 'Normal';
    const summary =
      typeof item.summary === 'string' ? item.summary.trim().slice(0, 220) : '';
    const watchOut =
      typeof item.watchOut === 'string' ? item.watchOut.trim().slice(0, 220) : '';
    const draftReply =
      typeof item.draftReply === 'string' ? item.draftReply.trim().slice(0, 300) : '';

    const actions = sanitizeAiActions(item.actions, snapshot).slice(0, 5);

    results.push({
      id,
      siteId: matchedSite?.id ?? null,
      siteName: matchedSite?.name ?? rawSiteName,
      priority,
      summary: summary || 'Update reviewed from WhatsApp notification.',
      watchOut,
      draftReply,
      actions,
    });
  }

  return results;
}

export function sanitizeWhatsappDailyContext(rawParsed: unknown): WhatsappDailyContext | null {
  if (!rawParsed || typeof rawParsed !== 'object') return null;
  const ctx = (rawParsed as Record<string, unknown>).dailyContext;
  if (!ctx || typeof ctx !== 'object') return null;
  const obj = ctx as Record<string, unknown>;
  const daySummary =
    typeof obj.daySummary === 'string' ? obj.daySummary.trim().slice(0, 900) : '';
  const watchOuts =
    typeof obj.watchOuts === 'string' ? obj.watchOuts.trim().slice(0, 600) : '';
  const nextDayPriorities =
    typeof obj.nextDayPriorities === 'string'
      ? obj.nextDayPriorities.trim().slice(0, 900)
      : '';

  if (!daySummary && !watchOuts && !nextDayPriorities) return null;
  return { daySummary, watchOuts, nextDayPriorities };
}

export function normalizeWhatsappChatKey(
  sender: string | null | undefined,
  groupName: string | null | undefined
): string {
  const cleanGroup = (groupName ?? '')
    .trim()
    .replace(/\(\d+\s+(?:new\s+)?messages?\)$/i, '')
    .replace(/\s+/g, ' ')
    .toLowerCase();
  if (cleanGroup) return cleanGroup;

  return (sender ?? '')
    .trim()
    .replace(/^you:\s*/i, '')
    .replace(/\(\d+\s+(?:new\s+)?messages?\)$/i, '')
    .replace(/:\s*[^:]{1,40}$/, '')
    .replace(/\s+/g, ' ')
    .toLowerCase();
}

function normalizeSingleWhatsappLine(line: string): string {
  return line
    .trim()
    .replace(/^[^:\n]{1,40}:\s+/, '')
    .replace(/\s+/g, ' ')
    .toLowerCase();
}

function normalizeWhatsappLines(text: string): string[] {
  return text
    .split(/\r?\n/)
    .map(normalizeSingleWhatsappLine)
    .filter(Boolean);
}

const WA_PLACEHOLDER_NOISE_RE =
  /^(?:(?:[\p{Emoji_Presentation}\p{Extended_Pictographic}\uFE0F\u200D]+\s*)+)?(?:sent\s+a\s+(?:photo|image|video|gif|sticker|document|audio|voice\s+message|contact|location)\.?|(?:photo|image|video|gif|sticker|document|audio|voice\s+message|sample)\.?|\d+\s+new\s+messages?|checking for new messages.*)$/iu;

export function isWhatsappPlaceholderNoise(line: string): boolean {
  const cleaned = line
    .trim()
    .replace(/^[^:\n]{1,40}:\s+/, '')
    .replace(/\s+/g, ' ');
  if (!cleaned) return true;
  return WA_PLACEHOLDER_NOISE_RE.test(cleaned);
}

/**
 * Strips lines already seen in recent (24-36h) notifications plus Android WhatsApp
 * placeholder noise ("Sent a photo", "Sample", etc.) from stacked `[not_text_lines]`
 * banners so yesterday's conversations never re-enter today's AI queue alongside a
 * new "Okay sir" reply.
 */
export function extractNewWhatsappLines(
  messageText: string,
  recentRows: {
    sender: string;
    group_name: string;
    message_text: string;
    received_at: string;
  }[],
  sender: string,
  groupName: string,
  windowMs = 36 * 60 * 60_000,
  nowMs = Date.now()
): { keptText: string; strippedCount: number } {
  const rawLines = messageText
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean);
  if (rawLines.length === 0) {
    return { keptText: '', strippedCount: 0 };
  }

  const targetChat = normalizeWhatsappChatKey(sender, groupName);
  const sameChatSeen = new Set<string>();
  const crossChatLongSeen = new Set<string>();

  for (const row of recentRows) {
    const rowMs = Date.parse(row.received_at);
    if (!Number.isNaN(rowMs) && nowMs - rowMs > windowMs) continue;
    const rowChat = normalizeWhatsappChatKey(row.sender, row.group_name);
    const sameChat = !targetChat || !rowChat || rowChat === targetChat;

    for (const norm of normalizeWhatsappLines(row.message_text)) {
      if (sameChat) {
        sameChatSeen.add(norm);
      } else if (norm.length >= 25) {
        crossChatLongSeen.add(norm);
      }
    }
  }

  const kept: string[] = [];
  let strippedCount = 0;

  for (const rawLine of rawLines) {
    if (isWhatsappPlaceholderNoise(rawLine)) {
      strippedCount++;
      continue;
    }
    const norm = normalizeSingleWhatsappLine(rawLine);
    if (!norm) {
      strippedCount++;
      continue;
    }
    if (sameChatSeen.has(norm) || (norm.length >= 25 && crossChatLongSeen.has(norm))) {
      strippedCount++;
      continue;
    }
    kept.push(rawLine);
  }

  return {
    keptText: kept.join('\n').slice(0, WA_MAX_MESSAGE_TEXT_LEN),
    strippedCount,
  };
}

/**
 * Detects duplicate WhatsApp notifications that cross fixed 2-minute bucket edges
 * or repeat lines inside stacked Android notification banners within `windowMs`.
 * Returns false whenever a stacked banner contains at least one genuinely new line.
 */
export function isRecentDuplicateWhatsappMessage(
  candidate: { sender: string; groupName: string; messageText: string },
  recentRows: {
    sender: string;
    group_name: string;
    message_text: string;
    received_at: string;
  }[],
  windowMs = 15 * 60_000,
  nowMs = Date.now()
): boolean {
  if (!Array.isArray(recentRows) || recentRows.length === 0) return false;
  const targetChat = normalizeWhatsappChatKey(candidate.sender, candidate.groupName);
  const fullNormalized = candidate.messageText.trim().replace(/\s+/g, ' ').toLowerCase();
  if (!fullNormalized) return false;
  const incomingLines = normalizeWhatsappLines(candidate.messageText);

  const seenFullTexts = new Set<string>();
  const seenLines = new Set<string>();

  for (const row of recentRows) {
    const rowMs = Date.parse(row.received_at);
    if (!Number.isNaN(rowMs) && nowMs - rowMs > windowMs) continue;
    const rowChat = normalizeWhatsappChatKey(row.sender, row.group_name);
    if (targetChat && rowChat && rowChat !== targetChat) continue;

    const rowFull = row.message_text.trim().replace(/\s+/g, ' ').toLowerCase();
    if (rowFull) seenFullTexts.add(rowFull);
    for (const line of normalizeWhatsappLines(row.message_text)) {
      seenLines.add(line);
    }
  }

  if (seenFullTexts.has(fullNormalized)) return true;
  if (incomingLines.length > 0 && seenLines.size > 0) {
    return incomingLines.every((line) => seenLines.has(line));
  }
  return false;
}

/**
 * Pure info-only messages (no actionable tasks, non-High priority, no watchOut)
 * can be archived directly as `'Applied'` so they stay in Daily Context & 36h AI
 * memory without cluttering the PM's Ready for Review queue.
 */
export function shouldAutoArchiveProcessedItem(item: ProcessedWhatsappResult): boolean {
  return (
    item.actions.length === 0 &&
    item.priority !== 'High' &&
    !item.watchOut.trim()
  );
}
