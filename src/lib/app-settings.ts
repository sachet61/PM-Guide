/**
 * Pure browser- and server-safe application settings for rate limits,
 * batching, model choice, and WhatsApp inbox automation.
 *
 * Stored server-side in a single reserved Supabase `whatsapp_inbox` row
 * (`dedupe_key = '__jcg_pm_settings__'`, `status = 'Dismissed'`, `processed_at = null`)
 * so zero database schema migration is required and it is automatically
 * excluded from inbox queues, cooldown checks, and context history.
 */

import {
  DEFAULT_WA_CONTACTS,
  WA_CONTACT_ROLES,
  type WhatsappContactRole,
  type WhatsappContactRule,
} from './whatsapp-context.ts';

export const SETTINGS_DEDUPE_KEY = '__jcg_pm_settings__';
export const SETTINGS_LOCAL_KEY = 'jcg-pm-command:settings:v1';
export const MAX_WA_CONTACTS = 40;

export const ALLOWED_AI_MODELS = [
  'gemini-3.5-flash-lite',
  'gemini-flash-lite-latest',
  'gemini-flash-latest',
  'gemini-helium',
  'gemini-4-hydrogen',
] as const;

export type AllowedAiModel = (typeof ALLOWED_AI_MODELS)[number];

const ALLOWED_MODEL_SET = new Set<string>(ALLOWED_AI_MODELS);

export interface AppSettings {
  /** Enable minimum cooldown interval between scheduled/manual WhatsApp batch calls. */
  cooldownEnabled: boolean;
  /** Cooldown wait time in minutes (5–120) when cooldownEnabled is true. */
  batchIntervalMinutes: number;
  /** Enable sliding-window per-minute rate limit on manual AI Chat. */
  chatRateLimitEnabled: boolean;
  /** Max manual AI Chat requests per minute (5–60) when chatRateLimitEnabled is true. */
  chatRateLimitMax: number;
  /** Master pause/resume toggle for MacroDroid /api/ai/whatsapp-ingest queuing. */
  ingestEnabled: boolean;
  /** Skip collapsed Android summaries ("3 new messages") and unexpanded tokens. */
  filterNoiseEnabled: boolean;
  /** Bundle stored history (last 36h) + yesterday summary into every batch run. */
  useFullContextEnabled: boolean;
  /** Auto-update today's Daily Context & Next-Day Brief in pm_daily_summaries. */
  autoDailySummaryEnabled: boolean;
  /** Maximum pending WhatsApp messages sent in a single Gemini batch call (5–50). */
  maxBatchSize: number;
  /** Auto-archive zero-action, non-urgent messages directly into Applied (keeps in AI context). */
  autoArchiveInfoOnly: boolean;
  /** Include messages from the PM's own WhatsApp ("what I did & said"). */
  includeSelfMessages: boolean;
  /** When true, ignore incoming WhatsApp messages that do not match whatsappContacts. */
  onlyAllowedContacts: boolean;
  /** User-configured name/role mappings used strictly for WhatsApp messages. */
  whatsappContacts: WhatsappContactRule[];
  /** Cost-efficient Gemini model used for both AI Chat and WhatsApp batch runs. */
  model: AllowedAiModel;
}

export const DEFAULT_APP_SETTINGS: AppSettings = {
  cooldownEnabled: true,
  batchIntervalMinutes: 10,
  chatRateLimitEnabled: true,
  chatRateLimitMax: 12,
  ingestEnabled: true,
  filterNoiseEnabled: true,
  useFullContextEnabled: true,
  autoDailySummaryEnabled: true,
  maxBatchSize: 30,
  autoArchiveInfoOnly: true,
  includeSelfMessages: true,
  onlyAllowedContacts: false,
  whatsappContacts: DEFAULT_WA_CONTACTS.map((c) => ({ ...c })),
  model: 'gemini-3.5-flash-lite',
};

const VALID_ROLES = new Set<string>(WA_CONTACT_ROLES);

function clampInt(raw: unknown, min: number, max: number, fallback: number): number {
  const num = typeof raw === 'number' ? raw : Number(raw);
  if (!Number.isFinite(num)) return fallback;
  return Math.min(max, Math.max(min, Math.round(num)));
}

function asBool(raw: unknown, fallback: boolean): boolean {
  return typeof raw === 'boolean' ? raw : fallback;
}

export function sanitizeWhatsappContacts(
  raw: unknown,
  fallback: WhatsappContactRule[] = DEFAULT_WA_CONTACTS
): WhatsappContactRule[] {
  if (!Array.isArray(raw)) {
    return fallback.map((c) => ({ ...c }));
  }
  const seen = new Set<string>();
  const result: WhatsappContactRule[] = [];
  for (let i = 0; i < raw.length && result.length < MAX_WA_CONTACTS; i++) {
    const entry = raw[i];
    if (!entry || typeof entry !== 'object') continue;
    const obj = entry as Record<string, unknown>;
    const matchName =
      typeof obj.matchName === 'string' ? obj.matchName.trim().slice(0, 60) : '';
    if (!matchName) continue;
    const key = matchName.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);

    const displayName =
      typeof obj.displayName === 'string' && obj.displayName.trim()
        ? obj.displayName.trim().slice(0, 60)
        : matchName;
    const role: WhatsappContactRole =
      typeof obj.role === 'string' && VALID_ROLES.has(obj.role)
        ? (obj.role as WhatsappContactRole)
        : 'Other';
    const id =
      typeof obj.id === 'string' && obj.id.trim()
        ? obj.id.trim().slice(0, 64)
        : `wa-${key.replace(/[^a-z0-9]+/g, '-')}`;

    result.push({ id, matchName, displayName, role });
  }
  return result;
}

export function sanitizeAppSettings(
  raw: unknown,
  base: AppSettings = DEFAULT_APP_SETTINGS
): AppSettings {
  if (!raw || typeof raw !== 'object') {
    return {
      ...base,
      whatsappContacts: base.whatsappContacts.map((c) => ({ ...c })),
    };
  }
  const obj = raw as Record<string, unknown>;
  const model: AllowedAiModel =
    typeof obj.model === 'string' && ALLOWED_MODEL_SET.has(obj.model)
      ? (obj.model as AllowedAiModel)
      : base.model;

  return {
    cooldownEnabled: asBool(obj.cooldownEnabled, base.cooldownEnabled),
    batchIntervalMinutes: clampInt(
      obj.batchIntervalMinutes,
      5,
      120,
      base.batchIntervalMinutes
    ),
    chatRateLimitEnabled: asBool(obj.chatRateLimitEnabled, base.chatRateLimitEnabled),
    chatRateLimitMax: clampInt(obj.chatRateLimitMax, 5, 60, base.chatRateLimitMax),
    ingestEnabled: asBool(obj.ingestEnabled, base.ingestEnabled),
    filterNoiseEnabled: asBool(obj.filterNoiseEnabled, base.filterNoiseEnabled),
    useFullContextEnabled: asBool(obj.useFullContextEnabled, base.useFullContextEnabled),
    autoDailySummaryEnabled: asBool(
      obj.autoDailySummaryEnabled,
      base.autoDailySummaryEnabled
    ),
    maxBatchSize: clampInt(obj.maxBatchSize, 5, 50, base.maxBatchSize),
    autoArchiveInfoOnly: asBool(obj.autoArchiveInfoOnly, base.autoArchiveInfoOnly),
    includeSelfMessages: asBool(obj.includeSelfMessages, base.includeSelfMessages),
    onlyAllowedContacts: asBool(obj.onlyAllowedContacts, base.onlyAllowedContacts),
    whatsappContacts: sanitizeWhatsappContacts(
      obj.whatsappContacts,
      base.whatsappContacts
    ),
    model,
  };
}

export const WA_SUMMARY_DRAFT_DEDUPE_KEY = '__jcg_pm_wa_summary_draft__';

export interface WhatsappDailySummaryDraft {
  logDate: string;
  daySummary: string;
  watchOuts: string;
  nextDayPriorities: string;
  generalBlock: string;
  tomorrowBlock: string;
  generatedAt: string;
  modelUsed?: string;
}

function asTrimmedStr(raw: unknown, maxLen: number): string {
  return typeof raw === 'string' ? raw.trim().slice(0, maxLen) : '';
}

export function sanitizeWhatsappDailySummaryDraft(
  raw: unknown
): WhatsappDailySummaryDraft | null {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const obj = raw as Record<string, unknown>;
  const logDate = asTrimmedStr(obj.logDate, 10);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(logDate)) return null;
  const daySummary = asTrimmedStr(obj.daySummary, 1000);
  const watchOuts = asTrimmedStr(obj.watchOuts, 800);
  const nextDayPriorities = asTrimmedStr(obj.nextDayPriorities, 1000);
  const generalBlock = asTrimmedStr(obj.generalBlock, 2000);
  const tomorrowBlock = asTrimmedStr(obj.tomorrowBlock, 2000);
  if (!generalBlock && !tomorrowBlock) return null;
  const generatedAt = asTrimmedStr(obj.generatedAt, 40) || new Date().toISOString();
  const modelUsed = asTrimmedStr(obj.modelUsed, 80);
  return {
    logDate,
    daySummary,
    watchOuts,
    nextDayPriorities,
    generalBlock,
    tomorrowBlock,
    generatedAt,
    ...(modelUsed ? { modelUsed } : {}),
  };
}
