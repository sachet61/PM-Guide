import { createClient, type SupabaseClient } from '@supabase/supabase-js';
import {
  checkRateLimit,
  getSupabaseServerConfig,
  verifyAiCaller,
  type AiHandlerResult,
} from './ai-server.ts';
import {
  buildGeminiInteractionRequestOptions,
  createGeminiClient,
  extractErrorStatus,
  getGeminiKeyRuntimeSnapshot,
  getModelTimeoutProfile,
  parseGeminiApiKeySlots,
  parseGeminiApiKeys,
  recordGeminiKeyEvent,
  summarizeGeminiSlotError,
} from './gemini-keys.ts';
import { getWorkingAiKeyStateFromDb } from './gemini-keys-db.ts';
import { loadServerAppSettings } from './settings-server.ts';
import {
  getGenerationConfigForModel,
  resolveCostEfficientModel,
} from './whatsapp-batch.ts';

const PROBE_RATE_LIMIT_MAX = 3;
const PROBE_RATE_LIMIT_WINDOW_MS = 60_000;

export interface KeyProbeResult {
  slotIndex: number;
  ok: boolean;
  status: number | null;
  reason: string;
  latencyMs: number;
  coolingUntil: string | null;
}

function createServiceSupabaseClient(): SupabaseClient | null {
  const supaCfg = getSupabaseServerConfig();
  const serviceKey = (process.env.SUPABASE_SERVICE_ROLE_KEY || '').trim();
  if (!supaCfg || !serviceKey) return null;
  return createClient(supaCfg.url, serviceKey, {
    auth: { persistSession: false, autoRefreshToken: false },
  });
}

function toIsoCooldowns(map: Record<string, number>): Record<string, string> {
  const out: Record<string, string> = {};
  for (const [slot, until] of Object.entries(map)) {
    if (Number.isFinite(until) && until > Date.now()) {
      out[slot] = new Date(until).toISOString();
    }
  }
  return out;
}

async function probeSingleKey(
  apiKey: string,
  slotIndex: number,
  model: string,
  coolingUntilMs: number | undefined
): Promise<KeyProbeResult> {
  const start = Date.now();
  const probeTimeoutMs = getModelTimeoutProfile(model).probeTimeoutMs;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), probeTimeoutMs);

  try {
    const ai = createGeminiClient(apiKey, probeTimeoutMs);
    const generationConfig = getGenerationConfigForModel(model);
    await ai.interactions.create(
      {
        model,
        input: 'Reply with OK',
        ...(generationConfig ? { generation_config: generationConfig } : {}),
        store: false,
      },
      buildGeminiInteractionRequestOptions(controller.signal, probeTimeoutMs)
    );
    const latencyMs = Date.now() - start;
    recordGeminiKeyEvent({
      at: new Date().toISOString(),
      label: 'probe',
      slotIndex,
      outcome: 'ok',
      status: 200,
      reason: 'OK',
      durationMs: latencyMs,
    });
    return {
      slotIndex,
      ok: true,
      status: 200,
      reason: 'OK',
      latencyMs,
      coolingUntil:
        coolingUntilMs && coolingUntilMs > Date.now()
          ? new Date(coolingUntilMs).toISOString()
          : null,
    };
  } catch (err) {
    const latencyMs = Date.now() - start;
    const status = extractErrorStatus(err);
    const reason = summarizeGeminiSlotError(err, probeTimeoutMs);
    recordGeminiKeyEvent({
      at: new Date().toISOString(),
      label: 'probe',
      slotIndex,
      outcome: 'error',
      status,
      reason,
      durationMs: latencyMs,
    });
    return {
      slotIndex,
      ok: false,
      status,
      reason,
      latencyMs,
      coolingUntil:
        coolingUntilMs && coolingUntilMs > Date.now()
          ? new Date(coolingUntilMs).toISOString()
          : null,
    };
  } finally {
    clearTimeout(timer);
  }
}

/**
 * Authenticated, strictly redacted Gemini key-pool diagnostic endpoint.
 * NEVER returns key values, prefixes, suffixes, or hashes.
 *
 * - GET: returns pool size, active model, Supabase `app_settings` state,
 *        cooldowns, and recent rotation/error events from this warm instance.
 * - POST: runs a parallel live ping across every loaded key slot to identify
 *         which keys work, which hit 429/403, or whether the model is 503-overloaded.
 */
export async function handleAiKeyDiagnosticsRequest(params: {
  method: string;
  headers: Record<string, string | string[] | undefined>;
  clientIp?: string;
}): Promise<AiHandlerResult> {
  const { method, headers, clientIp = 'unknown' } = params;

  const caller = await verifyAiCaller(headers, clientIp);
  if (!caller.ok) {
    return {
      status: caller.status ?? 401,
      headers: { 'Cache-Control': 'no-store' },
      body: { error: caller.error ?? 'Authentication required.' },
    };
  }

  const keys = parseGeminiApiKeys();
  const slots = parseGeminiApiKeySlots();
  const sb = createServiceSupabaseClient();
  const [{ settings }, dbState] = await Promise.all([
    loadServerAppSettings(sb ?? undefined),
    getWorkingAiKeyStateFromDb(sb, keys.length),
  ]);
  const model = resolveCostEfficientModel(settings.model || process.env.AI_MODEL);
  const runtime = getGeminiKeyRuntimeSnapshot(keys.length);

  if (method === 'GET') {
    return {
      status: 200,
      headers: { 'Cache-Control': 'no-store' },
      body: {
        keyPoolSize: keys.length,
        model,
        slots,
        dbState: {
          source: dbState.source,
          activeIndex: dbState.activeIndex,
          lastRotatedAt: dbState.lastRotatedAt,
          cooldowns: toIsoCooldowns(dbState.cooldowns),
        },
        memoryState: {
          lastWorkingSlotIndex: runtime.lastWorkingSlotIndex,
          cooldowns: toIsoCooldowns(runtime.activeCooldowns),
        },
        recentEvents: runtime.recentEvents,
      },
    };
  }

  if (method !== 'POST') {
    return {
      status: 405,
      headers: { 'Cache-Control': 'no-store', Allow: 'GET, POST' },
      body: { error: 'Method not allowed.' },
    };
  }

  if (keys.length === 0) {
    return {
      status: 503,
      headers: { 'Cache-Control': 'no-store' },
      body: { error: 'No Gemini API keys are configured on the server.' },
    };
  }

  const limit = checkRateLimit(
    `key-probe:${caller.rateKey ?? clientIp}`,
    Date.now(),
    PROBE_RATE_LIMIT_MAX,
    PROBE_RATE_LIMIT_WINDOW_MS
  );
  if (!limit.allowed) {
    return {
      status: 429,
      headers: {
        'Cache-Control': 'no-store',
        'Retry-After': String(limit.retryAfterSec),
      },
      body: {
        error: `Please wait ${limit.retryAfterSec}s before running another key test.`,
      },
    };
  }

  const mergedCooldowns: Record<string, number> = {
    ...dbState.cooldowns,
    ...runtime.activeCooldowns,
  };

  const results = await Promise.all(
    keys.map((key, idx) =>
      probeSingleKey(key, idx, model, mergedCooldowns[String(idx)])
    )
  );

  const workingCount = results.filter((r) => r.ok).length;
  const overloadedCount = results.filter(
    (r) => r.status === 503 || /503|unavailable|overloaded/i.test(r.reason)
  ).length;
  const quotaCount = results.filter(
    (r) => r.status === 429 || /429|quota|limit/i.test(r.reason)
  ).length;
  const authFailCount = results.filter(
    (r) => r.status === 401 || r.status === 403 || /invalid|permission/i.test(r.reason)
  ).length;

  const updatedRuntime = getGeminiKeyRuntimeSnapshot(keys.length);

  return {
    status: 200,
    headers: { 'Cache-Control': 'no-store' },
    body: {
      keyPoolSize: keys.length,
      model,
      slots,
      workingCount,
      modelOverloaded: overloadedCount >= Math.max(2, Math.ceil(results.length / 2)),
      summary: {
        ok: workingCount,
        overloaded503: overloadedCount,
        quota429: quotaCount,
        authErrors: authFailCount,
      },
      results: results.map((r) => ({
        ...r,
        source: slots[r.slotIndex]?.source ?? `Slot ${r.slotIndex}`,
        maskedKey: slots[r.slotIndex]?.maskedKey ?? '••••',
      })),
      dbState: {
        source: dbState.source,
        activeIndex: dbState.activeIndex,
        lastRotatedAt: dbState.lastRotatedAt,
        cooldowns: toIsoCooldowns(dbState.cooldowns),
      },
      memoryState: {
        lastWorkingSlotIndex: updatedRuntime.lastWorkingSlotIndex,
        cooldowns: toIsoCooldowns(updatedRuntime.activeCooldowns),
      },
      recentEvents: updatedRuntime.recentEvents,
    },
  };
}
