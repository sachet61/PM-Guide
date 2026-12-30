import { createClient } from '@supabase/supabase-js';
import {
  DEFAULT_APP_SETTINGS,
  SETTINGS_DEDUPE_KEY,
  sanitizeAppSettings,
  type AppSettings,
} from './app-settings.ts';
import {
  getSupabaseServerConfig,
  verifyAiCaller,
  type AiHandlerResult,
} from './ai-server.ts';
import {
  resolveBatchIntervalMinutes,
  resolveCostEfficientModel,
} from './whatsapp-batch.ts';

const SETTINGS_CACHE_TTL_MS = 15_000;

let cachedSettings: { value: AppSettings; loadedAt: number } | null = null;

function envBaseSettings(): AppSettings {
  return {
    ...DEFAULT_APP_SETTINGS,
    batchIntervalMinutes: resolveBatchIntervalMinutes(
      process.env.WHATSAPP_BATCH_INTERVAL_MINUTES
    ),
    model: resolveCostEfficientModel(process.env.AI_MODEL) as AppSettings['model'],
  };
}

function createServiceClient() {
  const supaCfg = getSupabaseServerConfig();
  const serviceKey = (process.env.SUPABASE_SERVICE_ROLE_KEY || '').trim();
  if (!supaCfg || !serviceKey) return null;
  return createClient(supaCfg.url, serviceKey, {
    auth: { persistSession: false, autoRefreshToken: false },
  });
}

export function resetSettingsCacheForTests() {
  cachedSettings = null;
}

/**
 * Loads server-persisted settings with a short 15s cache to avoid extra
 * Supabase reads on bursts. Always falls back safely to env defaults.
 */
export async function loadServerAppSettings(
  existingClient?: ReturnType<typeof createServiceClient>
): Promise<{
  settings: AppSettings;
  persisted: boolean;
}> {
  if (cachedSettings && Date.now() - cachedSettings.loadedAt < SETTINGS_CACHE_TTL_MS) {
    return { settings: cachedSettings.value, persisted: true };
  }

  const fallback = envBaseSettings();
  const sb = existingClient ?? createServiceClient();
  if (!sb) {
    return { settings: fallback, persisted: false };
  }

  const controller = new AbortController();
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeoutPromise = new Promise<never>((_resolve, reject) => {
    timer = setTimeout(() => {
      controller.abort();
      const err = new Error('Supabase app settings lookup timed out after 1500ms');
      err.name = 'AbortError';
      reject(err);
    }, 1_500);
  });

  try {
    const query = sb
      .from('whatsapp_inbox')
      .select('ai_actions_json')
      .eq('dedupe_key', SETTINGS_DEDUPE_KEY);
    const maybeAbort =
      typeof (query as { abortSignal?: (s: AbortSignal) => typeof query }).abortSignal ===
      'function'
        ? (query as { abortSignal: (s: AbortSignal) => typeof query }).abortSignal(
            controller.signal
          )
        : query;

    const { data, error } = await Promise.race([maybeAbort.maybeSingle(), timeoutPromise]);

    if (error || !data) {
      cachedSettings = { value: fallback, loadedAt: Date.now() };
      return { settings: fallback, persisted: true };
    }

    const sanitized = sanitizeAppSettings(
      (data as { ai_actions_json?: unknown }).ai_actions_json,
      fallback
    );
    cachedSettings = { value: sanitized, loadedAt: Date.now() };
    return { settings: sanitized, persisted: true };
  } catch (err) {
    console.warn(
      '[settings-server] Settings read failed/timed out; using defaults:',
      err instanceof Error ? err.message : String(err)
    );
    return { settings: fallback, persisted: false };
  } finally {
    if (timer) clearTimeout(timer);
  }
}

export async function handleSettingsRequest(params: {
  method: string;
  headers: Record<string, string | string[] | undefined>;
  body?: unknown;
  clientIp?: string;
}): Promise<AiHandlerResult> {
  const { method, headers, body, clientIp = 'unknown' } = params;

  const auth = await verifyAiCaller(headers, clientIp);
  if (!auth.ok) {
    return {
      status: auth.status ?? 401,
      headers: { 'Cache-Control': 'no-store' },
      body: { error: auth.error ?? 'Authentication required.' },
    };
  }

  if (method === 'GET') {
    const { settings, persisted } = await loadServerAppSettings();
    return {
      status: 200,
      headers: { 'Cache-Control': 'no-store' },
      body: { settings, persisted },
    };
  }

  if (method === 'PUT' || method === 'POST') {
    const fallback = envBaseSettings();
    const nextSettings = sanitizeAppSettings(body, fallback);
    const sb = createServiceClient();
    if (!sb) {
      return {
        status: 503,
        headers: { 'Cache-Control': 'no-store' },
        body: {
          error:
            'Server database settings are unavailable. Set SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY on Vercel.',
        },
      };
    }

    const { error } = await sb.from('whatsapp_inbox').upsert(
      {
        dedupe_key: SETTINGS_DEDUPE_KEY,
        sender: 'system',
        group_name: 'settings',
        message_text: 'JCG PM Command Settings',
        status: 'Dismissed',
        ai_actions_json: nextSettings,
        processed_at: null,
      },
      { onConflict: 'dedupe_key' }
    );

    if (error) {
      return {
        status: 502,
        headers: { 'Cache-Control': 'no-store' },
        body: { error: 'Could not save settings to database.' },
      };
    }

    cachedSettings = { value: nextSettings, loadedAt: Date.now() };
    return {
      status: 200,
      headers: { 'Cache-Control': 'no-store' },
      body: { settings: nextSettings, persisted: true },
    };
  }

  return {
    status: 405,
    headers: { 'Cache-Control': 'no-store', Allow: 'GET, PUT' },
    body: { error: 'Method not allowed.' },
  };
}
