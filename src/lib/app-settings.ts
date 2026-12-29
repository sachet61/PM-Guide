/**
 * Pure browser- and server-safe application settings for rate limits,
 * batching, model choice, and WhatsApp inbox automation.
 *
 * Stored server-side in a single reserved Supabase `whatsapp_inbox` row
 * (`dedupe_key = '__jcg_pm_settings__'`, `status = 'Dismissed'`, `processed_at = null`)
 * so zero database schema migration is required and it is automatically
 * excluded from inbox queues, cooldown checks, and context history.
 */

export const SETTINGS_DEDUPE_KEY = '__jcg_pm_settings__';
export const SETTINGS_LOCAL_KEY = 'jcg-pm-command:settings:v1';

export type AllowedAiModel = 'gemini-3.5-flash-lite' | 'gemini-helium';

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
  /** Include messages from the PM's second WhatsApp ("what I did & said"). */
  includeSelfMessages: boolean;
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
  includeSelfMessages: true,
  model: 'gemini-3.5-flash-lite',
};

function clampInt(raw: unknown, min: number, max: number, fallback: number): number {
  const num = typeof raw === 'number' ? raw : Number(raw);
  if (!Number.isFinite(num)) return fallback;
  return Math.min(max, Math.max(min, Math.round(num)));
}

function asBool(raw: unknown, fallback: boolean): boolean {
  return typeof raw === 'boolean' ? raw : fallback;
}

export function sanitizeAppSettings(
  raw: unknown,
  base: AppSettings = DEFAULT_APP_SETTINGS
): AppSettings {
  if (!raw || typeof raw !== 'object') {
    return { ...base };
  }
  const obj = raw as Record<string, unknown>;
  const model: AllowedAiModel =
    obj.model === 'gemini-helium' || obj.model === 'gemini-3.5-flash-lite'
      ? obj.model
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
    includeSelfMessages: asBool(obj.includeSelfMessages, base.includeSelfMessages),
    model,
  };
}
