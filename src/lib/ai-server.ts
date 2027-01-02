import type { GoogleGenAI } from '@google/genai';
import crypto from 'node:crypto';
import {
  AI_MAX_HISTORY_ITEM_LEN,
  AI_MAX_HISTORY_TURNS,
  AI_MAX_MESSAGE_LEN,
  AI_MAX_SNAPSHOT_BYTES,
  AI_RESPONSE_JSON_SCHEMA,
  sanitizeAiActions,
  type AiChatTurn,
  type AiWorkspaceSnapshot,
} from './ai-actions.ts';
import {
  GeminiKeyPoolExhaustedError,
  MIN_RETRY_BUDGET_MS,
  buildGeminiInteractionRequestOptions,
  executeWithModelFallback,
  parseGeminiApiKeys,
  redactPotentialApiKeys,
} from './gemini-keys.ts';
import {
  getWorkingAiKeyStateFromDb,
  persistWorkingAiKeyIndexNonBlocking,
} from './gemini-keys-db.ts';
import { selectRelevantSkills } from './jcg-skills.ts';
import { createClient, type SupabaseClient } from '@supabase/supabase-js';
import {
  formatDirectErpBriefingForAi,
  type ErpSnapshotLikeForAi,
} from './erp-rag.ts';
import {
  formatRagHitsForPrompt,
  retrieveRelevantPmContext,
} from './rag-server.ts';

function createServiceSupabaseClient(): SupabaseClient | null {
  const supaCfg = getSupabaseServerConfig();
  const serviceKey = (process.env.SUPABASE_SERVICE_ROLE_KEY || '').trim();
  if (!supaCfg || !serviceKey) return null;
  return createClient(supaCfg.url, serviceKey, {
    auth: { persistSession: false, autoRefreshToken: false },
  });
}
import {
  getGenerationConfigForModel,
  resolveCostEfficientModel,
} from './whatsapp-batch.ts';

export const AI_SERVER_TIMEOUT_MS = 52_000;
export const AI_AUTH_TIMEOUT_MS = 5_000;
export const AI_RATE_LIMIT_WINDOW_MS = 60_000;
export const AI_RATE_LIMIT_MAX_REQUESTS = 12;
const MAX_RATE_BUCKETS = 1000;
const ISO_DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

const SYSTEM_INSTRUCTION = [
  'You are the JCG PM Command AI Helper for a residential construction Project Manager overseeing 15 active sites across 4 engineers (Prabin R., Rojal, Basu, Milan).',
  'Always respond strictly in JSON matching the requested schema: { "reply": string, "actions": [...] }.',
  'Use the provided workspace snapshot as the single source of truth for exact siteId, siteName, itemKey, checkKey, blockerId, and current completion states.',
  'Never invent site IDs, routine item keys, or blocker IDs. Only include actions that match valid IDs/keys from the snapshot.',
  'Action rules:',
  '- To mark/unmark a routine checklist item (m1..m4, d1..d5, a1..a5, e1..e2): emit toggle_routine with exact itemKey and completed boolean.',
  '- Allowed actions ONLY: toggle_routine, update_daily_summary, create_blocker, resolve_blocker, and create_curing_timer. Do NOT emit legacy site-log actions (toggle_site_check, set_site_focus, append_site_note) — routine daily site reporting lives in Jadan ERP, and PM Command tracks exceptions only.',
  '- To record a site issue, missing item, or follow-up: emit create_blocker (instead of append_site_note) or put cross-site context in update_daily_summary.',
  "- To add today's tasks, to-dos, or general updates: emit update_daily_summary with summaryField \"general_log\". For Simon/CEO items use \"ceo_simon_sync_notes\". For tomorrow's priorities/tasks use \"tomorrow_priorities\".",
  "- To add a blocker: emit create_blocker with exact siteId, category, concise title, assignedTo (default to that site's engineer), and optional dueDate (YYYY-MM-DD).",
  '- To resolve an existing blocker: emit resolve_blocker with the exact blockerId from openBlockers.',
  '- To start a curing/de-shuttering timer: emit create_curing_timer with exact siteId, elementType (Slab, Staircase, Column/Beam, Wall/Plaster, Beam-Wall Joint), elementLabel, and castDate (YYYY-MM-DD).',
  'You have access to: (1) LATEST_ERP_SNAPSHOT (latest synced Jadan ERP metrics, engineer dispatch routes, active site statuses, project phases/targets, documents metadata, issues/completion records, concrete pours, stock levels, pending approvals), (2) WORKSPACE_SNAPSHOT_JSON (active day 16-item routine, daily summaries, open blockers, active curing timers, legacy site notes, recent WhatsApp recap), (3) HISTORICAL_RAG_CONTEXT (multi-week hybrid search matches labeled `erp`, `whatsapp`, `daily_summary`, `blocker`, or `sop`), and (4) ACTIVE_CONSTRUCTION_SKILLS (JCG SOPs).',
  'Source-of-truth precedence when sources disagree: (1) Jadan ERP (`LATEST_ERP_SNAPSHOT` / `erp` RAG hits) is authoritative for daily site reports, manpower, concrete pours, stock, phases, documents, and approvals; (2) PM Command records (`WORKSPACE_SNAPSHOT_JSON` / `daily_summary`, `blocker`, `sop` RAG hits) are authoritative for exceptions, active blockers, curing timers, PM decisions, and SOP rules; (3) WhatsApp messages (recent recap / `whatsapp` RAG hits) are informal field signals—surface them as latest updates or conflicts, never silently overriding ERP or PM records.',
  'Always include concise inline source citations in `reply` for factual claims: `[ERP YYYY-MM-DD]`, `[PM Record]`, `[WhatsApp YYYY-MM-DD]`, or `[SOP]`. Explicitly flag when today\'s DSR is missing/stale and call out any disagreement between sources (e.g., ERP vs. WhatsApp).',
  'If the user is asking a question (e.g., what is incomplete today, Thimi cement stock, who visits what site) or requesting a summary (e.g., WhatsApp/Simon draft), answer clearly in plain text inside `reply` and leave `actions` empty.',
  'When proposing actions, keep `reply` brief (1-3 sentences) summarizing what you prepared for review. Do not claim edits are already saved because the user taps Apply to confirm.',
].join('\n');

export interface AiHandlerResult {
  status: number;
  headers?: Record<string, string>;
  body: Record<string, unknown>;
}

export interface RateLimitResult {
  allowed: boolean;
  remaining: number;
  retryAfterSec: number;
}

interface RateBucket {
  timestamps: number[];
}

const rateBuckets = new Map<string, RateBucket>();

function pruneBuckets(now: number, windowMs: number) {
  for (const [key, bucket] of rateBuckets) {
    const fresh = bucket.timestamps.filter((t) => now - t < windowMs);
    if (fresh.length === 0) rateBuckets.delete(key);
    else bucket.timestamps = fresh;
  }
  while (rateBuckets.size > MAX_RATE_BUCKETS) {
    const oldestKey = rateBuckets.keys().next().value;
    if (!oldestKey) break;
    rateBuckets.delete(oldestKey);
  }
}

/**
 * Sliding-window rate limiter keyed by authenticated user ID (preferred)
 * or client IP. Note: in serverless deployments this guards each warm instance;
 * attach a shared Redis/KV store for strict cross-region quotas.
 */
export function checkRateLimit(
  key: string,
  now = Date.now(),
  maxRequests = AI_RATE_LIMIT_MAX_REQUESTS,
  windowMs = AI_RATE_LIMIT_WINDOW_MS
): RateLimitResult {
  pruneBuckets(now, windowMs);
  const existing = rateBuckets.get(key);
  const fresh = existing ? existing.timestamps.filter((t) => now - t < windowMs) : [];

  if (fresh.length >= maxRequests) {
    const oldest = fresh[0];
    const retryAfterSec = Math.max(1, Math.ceil((oldest + windowMs - now) / 1000));
    rateBuckets.set(key, { timestamps: fresh });
    return { allowed: false, remaining: 0, retryAfterSec };
  }

  fresh.push(now);
  rateBuckets.set(key, { timestamps: fresh });
  return {
    allowed: true,
    remaining: Math.max(0, maxRequests - fresh.length),
    retryAfterSec: 0,
  };
}

export function resetRateLimiterForTests() {
  rateBuckets.clear();
}

export function getHeaderValue(
  headers: Record<string, string | string[] | undefined>,
  name: string
): string {
  const lower = name.toLowerCase();
  for (const [k, v] of Object.entries(headers)) {
    if (k.toLowerCase() !== lower) continue;
    if (Array.isArray(v)) return v[0]?.trim() ?? '';
    return typeof v === 'string' ? v.trim() : '';
  }
  return '';
}

export function getSupabaseServerConfig(): { url: string; anonKey: string } | null {
  const url = (
    process.env.SUPABASE_URL ||
    process.env.VITE_SUPABASE_URL ||
    process.env.NEXT_PUBLIC_SUPABASE_URL ||
    ''
  ).trim();
  const anonKey = (
    process.env.SUPABASE_ANON_KEY ||
    process.env.VITE_SUPABASE_ANON_KEY ||
    process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY ||
    process.env.VITE_SUPABASE_PUBLISHABLE_KEY ||
    process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY ||
    ''
  ).trim();

  if (!url || !anonKey) return null;
  try {
    const parsed = new URL(url);
    if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') return null;
  } catch {
    return null;
  }
  return { url: url.replace(/\/+$/, ''), anonKey };
}

export function isProductionRuntime(): boolean {
  return process.env.NODE_ENV === 'production' || process.env.VERCEL === '1';
}

function getAllowedEmails(): Set<string> | null {
  const raw = (process.env.AI_ALLOWED_EMAILS || '').trim();
  if (!raw) return null;
  const list = raw
    .split(',')
    .map((e) => e.trim().toLowerCase())
    .filter(Boolean);
  return list.length > 0 ? new Set(list) : null;
}

export function timingSafeMatch(candidate: string, expected: string): boolean {
  const a = Buffer.from(candidate);
  const b = Buffer.from(expected);
  if (a.length !== b.length) return false;
  return crypto.timingSafeEqual(a, b);
}

interface AuthCheckResult {
  ok: boolean;
  status?: number;
  error?: string;
  rateKey?: string;
  mode?: 'supabase' | 'token' | 'dev-local';
}

/**
 * Verifies caller identity before invoking Gemini:
 * - Always validates Bearer tokens if provided (rejects invalid tokens even in dev).
 * - Always fails closed in production / Vercel when unauthenticated.
 * - Supports optional AI_ALLOWED_EMAILS allowlist and optional AI_ACCESS_TOKEN.
 */
export async function verifyAiCaller(
  headers: Record<string, string | string[] | undefined>,
  fallbackIp: string
): Promise<AuthCheckResult> {
  const authHeader = getHeaderValue(headers, 'authorization');
  const accessTokenHeader = getHeaderValue(headers, 'x-ai-access-token');
  const sharedSecret = (process.env.AI_ACCESS_TOKEN || '').trim();
  const supaCfg = getSupabaseServerConfig();
  const isProd = isProductionRuntime();

  // 1. Optional static shared access token (e.g., if Supabase isn't configured)
  if (accessTokenHeader) {
    if (!sharedSecret || !timingSafeMatch(accessTokenHeader, sharedSecret)) {
      return { ok: false, status: 401, error: 'Invalid AI access token.' };
    }
    return { ok: true, mode: 'token', rateKey: `token:${fallbackIp || 'shared'}` };
  }

  // 2. Supabase Bearer session verification
  if (authHeader) {
    const match = /^Bearer\s+(.+)$/i.exec(authHeader);
    const jwt = match?.[1]?.trim() ?? '';
    if (!jwt) {
      return { ok: false, status: 401, error: 'Invalid authorization header.' };
    }
    if (!supaCfg) {
      return {
        ok: false,
        status: 503,
        error: 'Session verification is not configured on the server.',
      };
    }

    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), AI_AUTH_TIMEOUT_MS);
    try {
      const resp = await fetch(`${supaCfg.url}/auth/v1/user`, {
        method: 'GET',
        headers: {
          apikey: supaCfg.anonKey,
          Authorization: `Bearer ${jwt}`,
        },
        signal: controller.signal,
      });

      if (!resp.ok) {
        return {
          ok: false,
          status: 401,
          error: 'Your sign-in session expired or is invalid. Please sign in again.',
        };
      }

      const user = (await resp.json()) as { id?: unknown; email?: unknown };
      const userId = typeof user.id === 'string' ? user.id : '';
      const email = typeof user.email === 'string' ? user.email.trim().toLowerCase() : '';
      if (!userId) {
        return { ok: false, status: 401, error: 'Unable to verify user session.' };
      }

      const allowlist = getAllowedEmails();
      if (allowlist && (!email || !allowlist.has(email))) {
        return {
          ok: false,
          status: 403,
          error: 'Your account is not authorized to use AI Helper on this deployment.',
        };
      }

      return { ok: true, mode: 'supabase', rateKey: `user:${userId}` };
    } catch (err) {
      if (err instanceof Error && err.name === 'AbortError') {
        return {
          ok: false,
          status: 504,
          error: 'Authentication check timed out. Please retry.',
        };
      }
      return {
        ok: false,
        status: 503,
        error: 'Unable to verify your sign-in session right now.',
      };
    } finally {
      clearTimeout(timer);
    }
  }

  // 3. Unauthenticated request: fail closed in production / Vercel!
  if (isProd) {
    if (!supaCfg && !sharedSecret) {
      return {
        ok: false,
        status: 503,
        error:
          'AI Helper auth is not configured for production. Set Supabase env vars or AI_ACCESS_TOKEN.',
      };
    }
    return {
      ok: false,
      status: 401,
      error: 'Please sign in to use AI Helper on this deployment.',
    };
  }

  // 4. Non-production local dev preview fallback (still rate-limited)
  return { ok: true, mode: 'dev-local', rateKey: `dev:${fallbackIp || 'local'}` };
}

export function extractClientIp(
  headers: Record<string, string | string[] | undefined>,
  socketRemoteAddress?: string
): string {
  const xff = getHeaderValue(headers, 'x-forwarded-for');
  if (xff) {
    const first = xff.split(',')[0]?.trim();
    if (first) return first;
  }
  const realIp = getHeaderValue(headers, 'x-real-ip');
  if (realIp) return realIp;
  return socketRemoteAddress?.trim() || 'unknown';
}

function normalizeHistory(rawHistory: unknown): AiChatTurn[] {
  if (!Array.isArray(rawHistory)) return [];
  const turns: AiChatTurn[] = [];
  for (const entry of rawHistory.slice(-AI_MAX_HISTORY_TURNS)) {
    if (!entry || typeof entry !== 'object') continue;
    const item = entry as Record<string, unknown>;
    const role = item.role === 'assistant' ? 'assistant' : item.role === 'user' ? 'user' : null;
    const text =
      typeof item.text === 'string'
        ? item.text.trim().slice(0, AI_MAX_HISTORY_ITEM_LEN)
        : '';
    if (role && text) {
      turns.push({ role, text });
    }
  }
  return turns;
}

export function normalizeAndValidateSnapshot(
  raw: unknown
): { snapshot: AiWorkspaceSnapshot | null; tooLarge: boolean } {
  if (!raw || typeof raw !== 'object') return { snapshot: null, tooLarge: false };
  let serializedBytes = 0;
  try {
    serializedBytes = Buffer.byteLength(JSON.stringify(raw), 'utf8');
  } catch {
    return { snapshot: null, tooLarge: false };
  }
  if (serializedBytes > AI_MAX_SNAPSHOT_BYTES) {
    return { snapshot: null, tooLarge: true };
  }

  const s = raw as Record<string, unknown>;
  const logDate = typeof s.logDate === 'string' && ISO_DATE_RE.test(s.logDate) ? s.logDate : '';
  if (!logDate) return { snapshot: null, tooLarge: false };

  const routineItems = Array.isArray(s.routineItems) ? s.routineItems.slice(0, 20) : [];
  const sites = Array.isArray(s.sites) ? s.sites.slice(0, 20) : [];
  const openBlockers = Array.isArray(s.openBlockers) ? s.openBlockers.slice(0, 25) : [];
  const activeTimers = Array.isArray(s.activeTimers) ? s.activeTimers.slice(0, 20) : [];
  const summaryObj =
    s.dailySummary && typeof s.dailySummary === 'object'
      ? (s.dailySummary as Record<string, unknown>)
      : {};

  const normalizedSites = sites.map((item) => {
    const o = item && typeof item === 'object' ? (item as Record<string, unknown>) : {};
    return {
      ...(o as unknown as AiWorkspaceSnapshot['sites'][number]),
      ...(typeof o.pmNote === 'string' && o.pmNote.trim()
        ? { pmNote: o.pmNote.trim().slice(0, 260) }
        : {}),
      ...(typeof o.auditNote === 'string' && o.auditNote.trim()
        ? { auditNote: o.auditNote.trim().slice(0, 200) }
        : {}),
    };
  });

  return {
    tooLarge: false,
    snapshot: {
      logDate,
      routineItems: routineItems as AiWorkspaceSnapshot['routineItems'],
      sites: normalizedSites,
      dailySummary: {
        generalLog:
          typeof summaryObj.generalLog === 'string' ? summaryObj.generalLog.slice(0, 500) : '',
        ceoSimonNotes:
          typeof summaryObj.ceoSimonNotes === 'string'
            ? summaryObj.ceoSimonNotes.slice(0, 500)
            : '',
        tomorrowPriorities:
          typeof summaryObj.tomorrowPriorities === 'string'
            ? summaryObj.tomorrowPriorities.slice(0, 500)
            : '',
      },
      openBlockers: openBlockers as AiWorkspaceSnapshot['openBlockers'],
      activeTimers: activeTimers as AiWorkspaceSnapshot['activeTimers'],
      ...(typeof s.recentWhatsappContext === 'string' && s.recentWhatsappContext.trim()
        ? { recentWhatsappContext: s.recentWhatsappContext.trim().slice(0, 1800) }
        : {}),
    },
  };
}

function getUpstreamErrorResponse(err: unknown): { status: number; message: string } {
  if (err instanceof GeminiKeyPoolExhaustedError) {
    return {
      status: err.status,
      message: err.message,
    };
  }

  const status =
    typeof err === 'object' &&
    err !== null &&
    'status' in err &&
    typeof (err as { status?: unknown }).status === 'number'
      ? (err as { status: number }).status
      : 500;
  const rawMessage = redactPotentialApiKeys(
    err instanceof Error ? err.message : String(err)
  );

  if (err instanceof Error && err.name === 'AbortError') {
    return {
      status: 504,
      message: `AI Helper request timed out (${rawMessage || 'deadline reached'}). Please tap Retry.`,
    };
  }
  if (status === 400 || status === 403 || /API_KEY_INVALID|PERMISSION_DENIED/i.test(rawMessage)) {
    return {
      status: status === 403 ? 403 : 400,
      message:
        'Unable to reach Gemini with the current API key. Please check Settings > Secrets.',
    };
  }
  if (status === 429 || /RESOURCE_EXHAUSTED/i.test(rawMessage)) {
    return {
      status: 429,
      message:
        'AI request limit reached right now. Wait a moment and retry, or check your key quota in Settings > Secrets.',
    };
  }
  if (status === 404 || /NOT_FOUND/i.test(rawMessage)) {
    return {
      status: 502,
      message: 'The configured AI model is temporarily unavailable. Please try again shortly.',
    };
  }
  return {
    status: 502,
    message: 'AI Helper could not complete that request. Please try again.',
  };
}

export async function withTimeout<T>(
  work: (signal: AbortSignal) => Promise<T>,
  timeoutMs: number
): Promise<T> {
  const controller = new AbortController();
  let timer: ReturnType<typeof setTimeout> | undefined;

  const timeoutPromise = new Promise<never>((_resolve, reject) => {
    timer = setTimeout(() => {
      controller.abort();
      const abortErr = new Error('Server request timed out.');
      abortErr.name = 'AbortError';
      reject(abortErr);
    }, timeoutMs);
  });

  try {
    return await Promise.race([work(controller.signal), timeoutPromise]);
  } finally {
    if (timer) clearTimeout(timer);
  }
}

export function handleAiStatusRequest(): AiHandlerResult {
  const supaCfg = getSupabaseServerConfig();
  const keys = parseGeminiApiKeys();
  return {
    status: 200,
    headers: { 'Cache-Control': 'no-store' },
    body: {
      configured: keys.length > 0,
      keyPoolSize: keys.length,
      authRequired: isProductionRuntime(),
      authConfigured: Boolean(supaCfg || process.env.AI_ACCESS_TOKEN?.trim()),
      model: resolveCostEfficientModel(process.env.AI_MODEL),
    },
  };
}

export async function handleAiChatRequest(params: {
  headers: Record<string, string | string[] | undefined>;
  body: unknown;
  clientIp?: string;
  settings?: {
    chatRateLimitEnabled?: boolean;
    chatRateLimitMax?: number;
    model?: string;
  };
}): Promise<AiHandlerResult> {
  const { headers, body, clientIp = 'unknown', settings } = params;

  const apiKeys = parseGeminiApiKeys();
  if (apiKeys.length === 0) {
    return {
      status: 503,
      headers: { 'Cache-Control': 'no-store' },
      body: {
        error:
          'AI Helper is not configured yet. Please check your Gemini API key in Settings > Secrets.',
      },
    };
  }

  // 1. Auth / session verification
  const auth = await verifyAiCaller(headers, clientIp);
  if (!auth.ok) {
    return {
      status: auth.status ?? 401,
      headers: { 'Cache-Control': 'no-store' },
      body: { error: auth.error ?? 'Authentication required.' },
    };
  }

  // 2. Rate limit per authenticated user ID or IP (configurable via Settings)
  const rateLimitEnabled = settings?.chatRateLimitEnabled !== false;
  const maxChatRequests =
    typeof settings?.chatRateLimitMax === 'number' && Number.isFinite(settings.chatRateLimitMax)
      ? Math.min(60, Math.max(5, Math.round(settings.chatRateLimitMax)))
      : AI_RATE_LIMIT_MAX_REQUESTS;
  const limit = rateLimitEnabled
    ? checkRateLimit(
        auth.rateKey ?? `ip:${clientIp}`,
        Date.now(),
        maxChatRequests,
        AI_RATE_LIMIT_WINDOW_MS
      )
    : { allowed: true, remaining: maxChatRequests, retryAfterSec: 0 };
  const baseHeaders: Record<string, string> = {
    'Cache-Control': 'no-store',
    'X-Auth-Mode': auth.mode ?? 'unknown',
    'X-RateLimit-Remaining': String(limit.remaining),
  };
  if (!limit.allowed) {
    return {
      status: 429,
      headers: {
        ...baseHeaders,
        'Retry-After': String(limit.retryAfterSec),
      },
      body: {
        error: `Too many requests. Please wait ${limit.retryAfterSec}s before trying again.`,
      },
    };
  }

  // 3. Validate message & bounded snapshot payload
  const record = body && typeof body === 'object' ? (body as Record<string, unknown>) : {};
  const message = typeof record.message === 'string' ? record.message.trim() : '';
  if (!message || message.length > AI_MAX_MESSAGE_LEN) {
    return {
      status: 400,
      headers: baseHeaders,
      body: {
        error: `Please enter a message between 1 and ${AI_MAX_MESSAGE_LEN.toLocaleString()} characters.`,
      },
    };
  }

  const { snapshot, tooLarge } = normalizeAndValidateSnapshot(record.snapshot);
  if (tooLarge) {
    return {
      status: 413,
      headers: baseHeaders,
      body: {
        error: 'Workspace context payload is too large. Please try again with fewer notes.',
      },
    };
  }
  if (!snapshot) {
    return {
      status: 400,
      headers: baseHeaders,
      body: { error: 'Invalid workspace context payload.' },
    };
  }

  const history = normalizeHistory(record.history);
  const skills = selectRelevantSkills(
    [message, ...history.map((h) => h.text)].join('\n'),
    3
  );

  // Start overall 52s request deadline before DB/RAG lookups so we always finish cleanly before Vercel's 60s cap.
  const requestDeadline = Date.now() + AI_SERVER_TIMEOUT_MS;
  const sbChat = createServiceSupabaseClient();
  // Load DB key state + latest ERP snapshot in parallel (bounded 2.5s timeout on ERP read)
  const loadLatestErpSnapshot = async (): Promise<ErpSnapshotLikeForAi | null> => {
    if (!sbChat) return null;
    try {
      const res = await withTimeout(
        async (signal) => {
          const q = sbChat
            .from('erp_daily_snapshots')
            .select('snapshot_date, created_at, raw_digest')
            .order('created_at', { ascending: false })
            .limit(1);
          const maybeAbort =
            typeof (q as { abortSignal?: (s: AbortSignal) => typeof q }).abortSignal === 'function'
              ? (q as { abortSignal: (s: AbortSignal) => typeof q }).abortSignal(signal)
              : q;
          return maybeAbort;
        },
        2_500
      );
      if (res.error || !Array.isArray(res.data) || res.data.length === 0) return null;
      return res.data[0] as ErpSnapshotLikeForAi;
    } catch {
      return null;
    }
  };

  const [keyState, latestErpRow] = await Promise.all([
    getWorkingAiKeyStateFromDb(sbChat, apiKeys.length),
    loadLatestErpSnapshot(),
  ]);
  const latestErpBlock = formatDirectErpBriefingForAi(latestErpRow, 4800);

  // Expanded Hybrid RAG: retrieve up to 12 past ERP/WhatsApp/summary/blocker/SOP chunks
  // Tightly capped (4s, max 2 keys, trackCooldowns: false) so embedding latency/quotas never burn or cool down chat keys.
  const ragRes = await retrieveRelevantPmContext({
    sb: sbChat,
    queryText: message,
    matchCount: 12,
    failover: {
      keys: apiKeys,
      dbActiveIndex: keyState.activeIndex,
      dbCooldowns: keyState.cooldowns,
      deadlineMs: Math.min(requestDeadline - 14_000, Date.now() + 4_000),
      maxAttempts: Math.min(2, apiKeys.length),
      trackCooldowns: false,
    },
  }).catch(() => ({ hits: [], schemaReady: false, usedVector: false }));
  const ragBlock = formatRagHitsForPrompt(ragRes.hits, 3800);

  const promptInput = [
    `ACTIVE_LOG_DATE: ${snapshot.logDate}`,
    `WORKSPACE_SNAPSHOT_JSON: ${JSON.stringify(snapshot)}`,
    ...(latestErpBlock ? [`LATEST_ERP_SNAPSHOT:\n${latestErpBlock}`] : []),
    ...(skills.promptBlock ? [`ACTIVE_CONSTRUCTION_SKILLS:\n${skills.promptBlock}`] : []),
    ...(ragBlock ? [`HISTORICAL_RAG_CONTEXT:\n${ragBlock}`] : []),
    `RECENT_CHAT:\n${
      history.length > 0
        ? history.map((t) => `${t.role === 'user' ? 'PM' : 'Assistant'}: ${t.text}`).join('\n')
        : 'None'
    }`,
    `CURRENT_PM_REQUEST:\n${message}`,
  ].join('\n\n');

  const model = resolveCostEfficientModel(settings?.model || process.env.AI_MODEL);
  const remainingBudgetMs = Math.max(
    MIN_RETRY_BUDGET_MS + 1_000,
    requestDeadline - Date.now()
  );

  try {
    const {
      result: interaction,
      modelUsed,
      primaryModel,
      fallbackUsed,
    } = await executeWithModelFallback({
      primaryModel: model,
      keys: apiKeys,
      dbActiveIndex: keyState.activeIndex,
      dbCooldowns: keyState.cooldowns,
      onWorkingIndexChange: (newIdx, cooldowns) =>
        persistWorkingAiKeyIndexNonBlocking(sbChat, newIdx, apiKeys.length, cooldowns),
      onCooldownChange: (cooldowns, curIdx) =>
        persistWorkingAiKeyIndexNonBlocking(sbChat, curIdx, apiKeys.length, cooldowns),
      totalTimeoutMs: remainingBudgetMs,
      label: 'chat',
      run: (ai, signal, meta) => {
        const generationConfig = getGenerationConfigForModel(meta.model);
        return ai.interactions.create(
          {
            model: meta.model,
            input: promptInput,
            system_instruction: SYSTEM_INSTRUCTION,
            ...(generationConfig ? { generation_config: generationConfig } : {}),
            response_format: {
              type: 'text',
              mime_type: 'application/json',
              schema: AI_RESPONSE_JSON_SCHEMA as unknown as Record<string, unknown>,
            },
            store: false,
          },
          buildGeminiInteractionRequestOptions(signal, meta.attemptTimeoutMs)
        );
      },
    });

    const rawText = interaction.output_text?.trim();
    if (!rawText) {
      return {
        status: 502,
        headers: baseHeaders,
        body: { error: 'AI Helper returned an empty response. Please try again.' },
      };
    }

    let parsed: unknown;
    try {
      parsed = JSON.parse(rawText);
    } catch {
      return {
        status: 502,
        headers: baseHeaders,
        body: { error: 'AI Helper returned an unreadable response. Please retry your message.' },
      };
    }

    const obj = parsed && typeof parsed === 'object' ? (parsed as Record<string, unknown>) : {};
    const reply =
      typeof obj.reply === 'string' && obj.reply.trim()
        ? obj.reply.trim().slice(0, 2000)
        : 'Here are the suggested updates based on your message.';
    const actions = sanitizeAiActions(obj.actions, snapshot).filter(
      (a) =>
        a.type !== 'toggle_site_check' &&
        a.type !== 'set_site_focus' &&
        a.type !== 'append_site_note'
    );

    return {
      status: 200,
      headers: baseHeaders,
      body: { reply, actions, modelUsed, primaryModel, fallbackUsed },
    };
  } catch (err) {
    const mapped = getUpstreamErrorResponse(err);
    return {
      status: mapped.status,
      headers: baseHeaders,
      body: { error: mapped.message },
    };
  }
}
