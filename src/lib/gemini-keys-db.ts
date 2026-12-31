import type { SupabaseClient } from '@supabase/supabase-js';

export const AI_KEY_ROTATION_SETTINGS_KEY = 'ai_key_rotation_state';
export const DB_LOOKUP_TIMEOUT_MS = 1_500;
export const DB_WRITE_TIMEOUT_MS = 1_500;

export interface KeyRotationDbState {
  activeIndex: number;
  lastRotatedAt: string;
  cooldowns?: Record<string, number>;
}

export interface LoadedKeyRotationState {
  activeIndex: number;
  cooldowns: Record<string, number>;
  lastRotatedAt: string | null;
  source: 'db' | 'fallback';
}

function isMissingAppSettingsTableError(err: unknown): boolean {
  if (!err || typeof err !== 'object') return false;
  const obj = err as { code?: unknown; message?: unknown };
  const code = typeof obj.code === 'string' ? obj.code : '';
  const msg = typeof obj.message === 'string' ? obj.message.toLowerCase() : '';
  return (
    code === '42P01' ||
    code === 'PGRST205' ||
    (msg.includes('app_settings') &&
      (msg.includes('does not exist') || msg.includes('schema cache')))
  );
}

function sanitizeCooldowns(
  raw: unknown,
  totalKeys: number,
  now = Date.now()
): Record<string, number> {
  if (!raw || typeof raw !== 'object') return {};
  const clean: Record<string, number> = {};
  for (const [k, v] of Object.entries(raw as Record<string, unknown>)) {
    const idx = Number(k);
    const until = Number(v);
    if (
      Number.isInteger(idx) &&
      idx >= 0 &&
      idx < totalKeys &&
      Number.isFinite(until) &&
      until > now
    ) {
      clean[String(idx)] = until;
    }
  }
  return clean;
}

async function withDbTimeout<T>(
  work: (signal: AbortSignal) => Promise<T>,
  timeoutMs: number,
  label: string
): Promise<T> {
  const controller = new AbortController();
  let timer: ReturnType<typeof setTimeout> | undefined;

  const timeoutPromise = new Promise<never>((_resolve, reject) => {
    timer = setTimeout(() => {
      controller.abort();
      const err = new Error(`Supabase ${label} timed out after ${timeoutMs}ms`);
      err.name = 'AbortError';
      reject(err);
    }, timeoutMs);
  });

  try {
    return await Promise.race([work(controller.signal), timeoutPromise]);
  } finally {
    if (timer) clearTimeout(timer);
  }
}

/**
 * Loads the persisted active Gemini key slot index and active per-slot cooldowns
 * from `public.app_settings` under `setting_key = 'ai_key_rotation_state'`.
 *
 * Strictly bounded by a 1500ms AbortController + Promise.race timeout so slow
 * Supabase responses can never stall an AI request.
 */
export async function getWorkingAiKeyStateFromDb(
  sb: SupabaseClient | null,
  totalKeys: number,
  timeoutMs = DB_LOOKUP_TIMEOUT_MS
): Promise<LoadedKeyRotationState> {
  if (!sb || totalKeys <= 1) {
    return { activeIndex: 0, cooldowns: {}, lastRotatedAt: null, source: 'fallback' };
  }

  try {
    const response = await withDbTimeout(
      async (signal) => {
        const builder = sb
          .from('app_settings')
          .select('setting_value')
          .eq('setting_key', AI_KEY_ROTATION_SETTINGS_KEY);

        const maybeWithAbort =
          typeof (builder as { abortSignal?: (s: AbortSignal) => typeof builder })
            .abortSignal === 'function'
            ? (builder as { abortSignal: (s: AbortSignal) => typeof builder }).abortSignal(
                signal
              )
            : builder;

        return await maybeWithAbort.maybeSingle();
      },
      Math.min(DB_LOOKUP_TIMEOUT_MS, Math.max(50, timeoutMs)),
      'app_settings read'
    );

    const { data, error } = (response ?? {}) as {
      data?: { setting_value?: unknown } | null;
      error?: unknown;
    };

    if (error) {
      if (isMissingAppSettingsTableError(error)) {
        console.warn(
          '[gemini-keys-db] Table public.app_settings is missing. Run supabase/migrations/20261230_app_settings.sql to persist active key index.'
        );
      } else {
        console.warn(
          '[gemini-keys-db] Read failed; falling back to slot 0:',
          (error as { message?: string }).message || String(error)
        );
      }
      return { activeIndex: 0, cooldowns: {}, lastRotatedAt: null, source: 'fallback' };
    }

    if (!data || !data.setting_value) {
      return { activeIndex: 0, cooldowns: {}, lastRotatedAt: null, source: 'fallback' };
    }

    const parsed =
      typeof data.setting_value === 'string'
        ? (JSON.parse(data.setting_value) as Partial<KeyRotationDbState>)
        : (data.setting_value as Partial<KeyRotationDbState>);

    const rawIdx = Number(parsed?.activeIndex);
    const activeIndex =
      Number.isInteger(rawIdx) && rawIdx >= 0 && rawIdx < totalKeys ? rawIdx : 0;
    const cooldowns = sanitizeCooldowns(parsed?.cooldowns, totalKeys);
    const lastRotatedAt =
      typeof parsed?.lastRotatedAt === 'string' ? parsed.lastRotatedAt : null;

    return { activeIndex, cooldowns, lastRotatedAt, source: 'db' };
  } catch (err) {
    console.warn(
      '[gemini-keys-db] Read aborted/failed; falling back to slot 0:',
      err instanceof Error ? err.message : String(err)
    );
    return { activeIndex: 0, cooldowns: {}, lastRotatedAt: null, source: 'fallback' };
  }
}

export async function getWorkingAiKeyIndexFromDb(
  sb: SupabaseClient | null,
  totalKeys: number,
  timeoutMs = DB_LOOKUP_TIMEOUT_MS
): Promise<number> {
  const state = await getWorkingAiKeyStateFromDb(sb, totalKeys, timeoutMs);
  return state.activeIndex;
}

/**
 * Upserts the active Gemini key slot index (and optional cooldown map) into
 * `public.app_settings` under `setting_key = 'ai_key_rotation_state'`.
 *
 * Strictly bounded by a 1500ms AbortController + Promise.race timeout and
 * never throws so it is safe to run non-blockingly.
 */
export async function setWorkingAiKeyIndexInDb(
  sb: SupabaseClient | null,
  activeIndex: number,
  totalKeys: number,
  cooldowns?: Record<string, number>,
  timeoutMs = DB_WRITE_TIMEOUT_MS
): Promise<void> {
  if (!sb || totalKeys <= 1) return;

  const validIndex = Math.max(0, Math.min(Math.trunc(activeIndex), totalKeys - 1));
  const payload: KeyRotationDbState = {
    activeIndex: validIndex,
    lastRotatedAt: new Date().toISOString(),
    ...(cooldowns ? { cooldowns: sanitizeCooldowns(cooldowns, totalKeys) } : {}),
  };

  try {
    const response = await withDbTimeout(
      async (signal) => {
        const builder = sb.from('app_settings').upsert(
          {
            setting_key: AI_KEY_ROTATION_SETTINGS_KEY,
            setting_value: payload,
            updated_at: payload.lastRotatedAt,
          },
          { onConflict: 'setting_key' }
        );

        const maybeWithAbort =
          typeof (builder as { abortSignal?: (s: AbortSignal) => typeof builder })
            .abortSignal === 'function'
            ? (builder as { abortSignal: (s: AbortSignal) => typeof builder }).abortSignal(
                signal
              )
            : builder;

        return await maybeWithAbort;
      },
      Math.min(DB_WRITE_TIMEOUT_MS, Math.max(50, timeoutMs)),
      'app_settings upsert'
    );

    const error = (response as { error?: unknown } | undefined)?.error;
    if (error) {
      if (isMissingAppSettingsTableError(error)) {
        console.warn(
          '[gemini-keys-db] Cannot persist key state: public.app_settings table missing.'
        );
      } else {
        console.warn(
          '[gemini-keys-db] Upsert failed:',
          (error as { message?: string }).message || String(error)
        );
      }
    }
  } catch (err) {
    console.warn(
      '[gemini-keys-db] Upsert aborted/failed:',
      err instanceof Error ? err.message : String(err)
    );
  }
}

/** Backwards-compatible alias for `setWorkingAiKeyIndexInDb`. */
export const saveWorkingAiKeyIndexToDb = setWorkingAiKeyIndexInDb;

/**
 * Fire-and-forget wrapper that persists the active key slot and cooldown map
 * without blocking the HTTP response.
 */
export function persistWorkingAiKeyIndexNonBlocking(
  sb: SupabaseClient | null,
  activeIndex: number,
  totalKeys: number,
  cooldowns?: Record<string, number>
): void {
  if (!sb || totalKeys <= 1) return;
  void setWorkingAiKeyIndexInDb(sb, activeIndex, totalKeys, cooldowns).catch(() => {
    // Already logged inside setWorkingAiKeyIndexInDb
  });
}
