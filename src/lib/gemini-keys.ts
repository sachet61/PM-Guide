import { GoogleGenAI } from '@google/genai';
import crypto from 'node:crypto';

const PLACEHOLDER_KEYS = new Set([
  'MY_GEMINI_API_KEY',
  'YOUR_GEMINI_API_KEY',
  'YOUR_API_KEY',
  'YOUR_KEY_HERE',
  'GEMINI_API_KEY',
  'GEMINI_API_KEYS',
  'REPLACE_ME',
  'CHANGE_ME',
  'PLACEHOLDER',
  'EXAMPLE',
  'NONE',
  'NULL',
  'UNDEFINED',
  'TODO',
  'XXX',
]);

export const DEFAULT_RATE_LIMIT_COOLDOWN_MS = 60_000;
export const DEFAULT_TRANSIENT_COOLDOWN_MS = 15_000;
export const DEFAULT_CHAT_PER_ATTEMPT_TIMEOUT_MS = 10_000;
export const DEFAULT_BATCH_PER_ATTEMPT_TIMEOUT_MS = 12_000;
export const DEFAULT_RAG_PER_ATTEMPT_TIMEOUT_MS = 2_500;
export const DEFAULT_FALLBACK_MODEL = 'gemini-3.5-flash-lite';
export const DEFAULT_PRIMARY_MODEL_MAX_SLOTS = 2;
export const DEFAULT_PRIMARY_MODEL_PER_ATTEMPT_TIMEOUT_MS = 25_000;
export const DEFAULT_FALLBACK_RESERVE_MS = 14_000;
export const DEFAULT_FALLBACK_PER_ATTEMPT_TIMEOUT_MS = 14_000;
export const MIN_RETRY_BUDGET_MS = 2_000;

export interface ModelTimeoutProfile {
  primaryPerAttemptTimeoutMs: number;
  fallbackReserveMs: number;
  fallbackPerAttemptTimeoutMs: number;
  probeTimeoutMs: number;
}

/**
 * Per-model timeout budgets tuned for Vercel Hobby's 60s limit.
 * Heavier reasoning models and floating `-latest` aliases (which omit
 * `thinking_level`) get longer primary attempt windows while reserving enough
 * time for an immediate `gemini-3.5-flash-lite` fallback.
 */
export function getModelTimeoutProfile(model: string): ModelTimeoutProfile {
  switch (model.trim()) {
    case 'gemini-3.5-flash-lite':
      return {
        primaryPerAttemptTimeoutMs: 18_000,
        fallbackReserveMs: 12_000,
        fallbackPerAttemptTimeoutMs: 12_000,
        probeTimeoutMs: 8_000,
      };
    case 'gemini-flash-lite-latest':
      return {
        primaryPerAttemptTimeoutMs: 22_000,
        fallbackReserveMs: 14_000,
        fallbackPerAttemptTimeoutMs: 14_000,
        probeTimeoutMs: 14_000,
      };
    case 'gemini-helium':
      return {
        primaryPerAttemptTimeoutMs: 25_000,
        fallbackReserveMs: 14_000,
        fallbackPerAttemptTimeoutMs: 14_000,
        probeTimeoutMs: 14_000,
      };
    case 'gemini-flash-latest':
      return {
        primaryPerAttemptTimeoutMs: 26_000,
        fallbackReserveMs: 14_000,
        fallbackPerAttemptTimeoutMs: 14_000,
        probeTimeoutMs: 16_000,
      };
    case 'gemini-4-hydrogen':
      return {
        primaryPerAttemptTimeoutMs: 30_000,
        fallbackReserveMs: 15_000,
        fallbackPerAttemptTimeoutMs: 15_000,
        probeTimeoutMs: 18_000,
      };
    default:
      return {
        primaryPerAttemptTimeoutMs: DEFAULT_PRIMARY_MODEL_PER_ATTEMPT_TIMEOUT_MS,
        fallbackReserveMs: DEFAULT_FALLBACK_RESERVE_MS,
        fallbackPerAttemptTimeoutMs: DEFAULT_FALLBACK_PER_ATTEMPT_TIMEOUT_MS,
        probeTimeoutMs: 14_000,
      };
  }
}
const MAX_KEY_SLOTS_TRACKED = 128;

const MAX_RECENT_KEY_EVENTS = 30;

export interface GeminiKeyEvent {
  at: string;
  label: string;
  model?: string;
  slotIndex: number;
  outcome: 'ok' | 'promoted' | 'error';
  status: number | null;
  reason: string;
  durationMs?: number;
}

let rotationCursor = Math.floor(Math.random() * 10_000);
let lastWorkingSlotIndex: number | null = null;
const keyCooldownUntil = new Map<string, number>();
const slotCooldownUntil = new Map<number, number>();
const recentKeyEvents: GeminiKeyEvent[] = [];

export function recordGeminiKeyEvent(event: GeminiKeyEvent) {
  recentKeyEvents.unshift({
    ...event,
    reason: redactPotentialApiKeys(event.reason).slice(0, 140),
  });
  if (recentKeyEvents.length > MAX_RECENT_KEY_EVENTS) {
    recentKeyEvents.length = MAX_RECENT_KEY_EVENTS;
  }
}

export function getGeminiKeyRuntimeSnapshot(totalKeys: number, now = Date.now()) {
  pruneCooldownMap(now);
  const activeCooldowns: Record<string, number> = {};
  for (const [idx, until] of slotCooldownUntil) {
    if (idx >= 0 && idx < totalKeys && until > now) {
      activeCooldowns[String(idx)] = until;
    }
  }
  return {
    lastWorkingSlotIndex,
    activeCooldowns,
    recentEvents: recentKeyEvents.slice(0, MAX_RECENT_KEY_EVENTS),
  };
}

export interface GeminiSlotFailure {
  slotIndex: number;
  reason: string;
  status: number | null;
  retryable: boolean;
}

export class GeminiKeyPoolExhaustedError extends Error {
  readonly slotErrors: GeminiSlotFailure[];
  readonly totalKeys: number;
  readonly status: number;
  readonly allTimedOut: boolean;

  constructor(slotErrors: GeminiSlotFailure[], totalKeys?: number) {
    const total =
      typeof totalKeys === 'number' && totalKeys > 0
        ? totalKeys
        : slotErrors.length;
    const summary = slotErrors
      .map((e) => `slot ${e.slotIndex}: ${e.reason}`)
      .join(', ');
    const prefix =
      total > slotErrors.length && slotErrors.length > 0
        ? `${slotErrors.length} of ${total} tried: `
        : '';
    super(
      redactPotentialApiKeys(
        summary
          ? `All Gemini keys failed (${prefix}${summary}).`
          : 'All Gemini keys failed.'
      )
    );
    this.name = 'GeminiKeyPoolExhaustedError';
    this.slotErrors = slotErrors;
    this.totalKeys = total;
    this.allTimedOut =
      slotErrors.length > 0 && slotErrors.every((e) => e.reason.startsWith('timeout'));

    if (this.allTimedOut) {
      this.status = 504;
    } else if (slotErrors.some((e) => e.status === 429 || /quota|limit|resource_exhausted/i.test(e.reason))) {
      this.status = 429;
    } else if (slotErrors.every((e) => e.status === 401 || e.status === 403 || /key|permission/i.test(e.reason))) {
      this.status = 403;
    } else {
      this.status = 502;
    }
  }
}

function digestKey(apiKey: string): string {
  return crypto.createHash('sha256').update(apiKey).digest('hex').slice(0, 16);
}

function stripOuterQuotes(raw: string): string {
  let value = raw.trim();
  for (let i = 0; i < 3; i++) {
    if (
      value.length >= 2 &&
      ((value.startsWith('"') && value.endsWith('"')) ||
        (value.startsWith("'") && value.endsWith("'")))
    ) {
      value = value.slice(1, -1).trim();
    } else {
      break;
    }
  }
  return value;
}

function cleanSingleToken(raw: string): string {
  const token = stripOuterQuotes(raw);
  if (!token) return '';
  const upper = token.toUpperCase();
  if (PLACEHOLDER_KEYS.has(upper) || /^YOUR_.*_KEY$/i.test(token)) {
    return '';
  }
  return token;
}

function extractTokensFromRaw(raw: string | undefined): string[] {
  const trimmed = stripOuterQuotes(raw ?? '');
  if (!trimmed) return [];

  if (trimmed.startsWith('[')) {
    try {
      const parsed = JSON.parse(trimmed);
      if (Array.isArray(parsed)) {
        return parsed
          .filter((item): item is string => typeof item === 'string')
          .map(cleanSingleToken)
          .filter(Boolean);
      }
    } catch {
      // Handle single-quoted JSON-like arrays or trailing commas gracefully
      const inner = trimmed.replace(/^\[|\]$/g, '');
      return inner
        .split(/[\s,;\n\r]+/)
        .map(cleanSingleToken)
        .filter(Boolean);
    }
  }

  return trimmed
    .split(/[,;\n\r]+/)
    .map(cleanSingleToken)
    .filter(Boolean);
}

export interface GeminiKeySlotMeta {
  slotIndex: number;
  source: string;
  maskedKey: string;
}

/**
 * Masks an API key down to only its trailing 4 characters (e.g. `••••a1b2`)
 * so the owner can match slots against Vercel/AI Studio without exposing a usable secret.
 */
export function maskApiKeyForDisplay(apiKey: string): string {
  const clean = apiKey.trim();
  if (clean.length <= 4) return '••••';
  return `••••${clean.slice(-4)}`;
}

/**
 * Returns redacted per-slot metadata showing which environment variable entry
 * populated each slot index (`GEMINI_API_KEY` vs `GEMINI_API_KEYS[i]`).
 */
export function parseGeminiApiKeySlots(
  primaryRaw = process.env.GEMINI_API_KEY,
  extraRaw = process.env.GEMINI_API_KEYS
): GeminiKeySlotMeta[] {
  const seen = new Set<string>();
  const out: GeminiKeySlotMeta[] = [];

  const primaryTokens = extractTokensFromRaw(primaryRaw);
  primaryTokens.forEach((token, idx) => {
    if (seen.has(token)) return;
    seen.add(token);
    out.push({
      slotIndex: out.length,
      source: primaryTokens.length === 1 ? 'GEMINI_API_KEY' : `GEMINI_API_KEY[${idx}]`,
      maskedKey: maskApiKeyForDisplay(token),
    });
  });

  const extraTokens = extractTokensFromRaw(extraRaw);
  extraTokens.forEach((token, idx) => {
    if (seen.has(token)) return;
    seen.add(token);
    out.push({
      slotIndex: out.length,
      source: `GEMINI_API_KEYS[${idx}]`,
      maskedKey: maskApiKeyForDisplay(token),
    });
  });

  return out;
}

/**
 * Parses Gemini API keys strictly from server-side environment variables
 * (`GEMINI_API_KEY` + `GEMINI_API_KEYS`). Never reads any `VITE_` variable.
 * Supports single keys, comma/newline-separated strings, and JSON arrays.
 */
export function parseGeminiApiKeys(
  primaryRaw = process.env.GEMINI_API_KEY,
  extraRaw = process.env.GEMINI_API_KEYS
): string[] {
  const seen = new Set<string>();
  const out: string[] = [];

  for (const token of [
    ...extractTokensFromRaw(primaryRaw),
    ...extractTokensFromRaw(extraRaw),
  ]) {
    if (seen.has(token)) continue;
    seen.add(token);
    out.push(token);
  }

  return out;
}

function pruneCooldownMap(now: number) {
  for (const [digest, until] of keyCooldownUntil) {
    if (until <= now) {
      keyCooldownUntil.delete(digest);
    }
  }
  while (keyCooldownUntil.size > MAX_KEY_SLOTS_TRACKED) {
    const oldest = keyCooldownUntil.keys().next().value;
    if (!oldest) break;
    keyCooldownUntil.delete(oldest);
  }

  for (const [idx, until] of slotCooldownUntil) {
    if (until <= now) {
      slotCooldownUntil.delete(idx);
    }
  }
  while (slotCooldownUntil.size > MAX_KEY_SLOTS_TRACKED) {
    const oldest = slotCooldownUntil.keys().next().value;
    if (oldest === undefined) break;
    slotCooldownUntil.delete(oldest);
  }
}

export function markGeminiKeyCooldown(
  apiKey: string,
  cooldownMs = DEFAULT_RATE_LIMIT_COOLDOWN_MS,
  now = Date.now()
) {
  if (!apiKey) return;
  pruneCooldownMap(now);
  keyCooldownUntil.set(digestKey(apiKey), now + Math.max(1_000, cooldownMs));
}

export function markGeminiSlotCooldown(
  slotIndex: number,
  cooldownMs = DEFAULT_RATE_LIMIT_COOLDOWN_MS,
  now = Date.now(),
  apiKey?: string
) {
  pruneCooldownMap(now);
  const until = now + Math.max(1_000, cooldownMs);
  if (Number.isInteger(slotIndex) && slotIndex >= 0) {
    slotCooldownUntil.set(slotIndex, Math.max(slotCooldownUntil.get(slotIndex) ?? 0, until));
  }
  if (apiKey) {
    keyCooldownUntil.set(
      digestKey(apiKey),
      Math.max(keyCooldownUntil.get(digestKey(apiKey)) ?? 0, until)
    );
  }
}

export function hydrateGeminiCooldowns(
  cooldowns: Record<string, number> | undefined,
  totalKeys: number,
  now = Date.now()
) {
  if (!cooldowns || typeof cooldowns !== 'object') return;
  pruneCooldownMap(now);
  for (const [rawIdx, rawUntil] of Object.entries(cooldowns)) {
    const idx = Number(rawIdx);
    const until = Number(rawUntil);
    if (
      Number.isInteger(idx) &&
      idx >= 0 &&
      idx < totalKeys &&
      Number.isFinite(until) &&
      until > now
    ) {
      const existing = slotCooldownUntil.get(idx) ?? 0;
      if (until > existing) {
        slotCooldownUntil.set(idx, until);
      }
    }
  }
}

export function exportGeminiSlotCooldowns(now = Date.now()): Record<string, number> {
  pruneCooldownMap(now);
  const out: Record<string, number> = {};
  for (const [idx, until] of slotCooldownUntil) {
    if (until > now) {
      out[String(idx)] = until;
    }
  }
  return out;
}

function getSlotCooldownUntil(slotIndex: number, apiKey: string): number {
  const byIndex = slotCooldownUntil.get(slotIndex) ?? 0;
  const byDigest = keyCooldownUntil.get(digestKey(apiKey)) ?? 0;
  return Math.max(byIndex, byDigest);
}

/**
 * Computes ordered slot indexes starting from `preferredStartIndex` (if provided)
 * or rotating cursor, ALWAYS skipping cooled-down slots first. If every slot is
 * cooling down, orders them by soonest expiry so requests never deadlock.
 */
export function getOrderedKeySlotIndices(
  keys: string[],
  preferredStartIndex?: number,
  now = Date.now()
): { indices: number[]; startIndex: number; cooledCount: number } {
  const n = keys.length;
  if (n === 0) return { indices: [], startIndex: 0, cooledCount: 0 };
  if (n === 1) {
    pruneCooldownMap(now);
    const cooledCount = getSlotCooldownUntil(0, keys[0]) > now ? 1 : 0;
    return { indices: [0], startIndex: 0, cooledCount };
  }

  pruneCooldownMap(now);

  let startIndex: number;
  if (
    typeof preferredStartIndex === 'number' &&
    Number.isInteger(preferredStartIndex) &&
    preferredStartIndex >= 0 &&
    preferredStartIndex < n
  ) {
    startIndex = preferredStartIndex;
  } else {
    startIndex = rotationCursor % n;
    rotationCursor = (rotationCursor + 1) % 1_000_000;
  }

  const healthy: number[] = [];
  const cooling: Array<{ idx: number; until: number }> = [];

  for (let offset = 0; offset < n; offset++) {
    const idx = (startIndex + offset) % n;
    const until = getSlotCooldownUntil(idx, keys[idx]);
    if (until <= now) {
      healthy.push(idx);
    } else {
      cooling.push({ idx, until });
    }
  }

  cooling.sort((a, b) => a.until - b.until);
  return {
    indices: [...healthy, ...cooling.map((item) => item.idx)],
    startIndex,
    cooledCount: cooling.length,
  };
}

export function getRotatedGeminiKeys(keys: string[], now = Date.now()): string[] {
  const { indices } = getOrderedKeySlotIndices(keys, undefined, now);
  return indices.map((idx) => keys[idx]);
}

function getCombinedErrorText(err: unknown): string {
  const parts: string[] = [];
  if (err instanceof Error) {
    if (err.name) parts.push(err.name);
    if (err.message) parts.push(err.message);
    const cause = (err as { cause?: unknown }).cause;
    if (cause instanceof Error) {
      if (cause.name) parts.push(cause.name);
      if (cause.message) parts.push(cause.message);
      const code = (cause as { code?: unknown }).code;
      if (typeof code === 'string' && code) parts.push(code);
    } else if (cause && typeof cause === 'object') {
      const code = (cause as { code?: unknown }).code;
      const message = (cause as { message?: unknown }).message;
      if (typeof code === 'string' && code) parts.push(code);
      if (typeof message === 'string' && message) parts.push(message);
    } else if (typeof cause === 'string' && cause) {
      parts.push(cause);
    }
    const code = (err as { code?: unknown }).code;
    if (typeof code === 'string' && code) parts.push(code);
  } else {
    parts.push(String(err));
  }
  return parts.join(' ');
}

export function extractErrorStatus(err: unknown): number | null {
  if (typeof err === 'object' && err !== null) {
    if ('status' in err && typeof (err as { status?: unknown }).status === 'number') {
      return (err as { status: number }).status;
    }
    if ('statusCode' in err && typeof (err as { statusCode?: unknown }).statusCode === 'number') {
      return (err as { statusCode: number }).statusCode;
    }
    if (
      'response' in err &&
      typeof (err as { response?: unknown }).response === 'object' &&
      (err as { response?: { status?: unknown } }).response !== null &&
      typeof (err as { response?: { status?: unknown } }).response?.status === 'number'
    ) {
      return (err as { response: { status: number } }).response.status;
    }
  }

  const msg = getCombinedErrorText(err);
  const httpMatch = /\b(400|401|403|404|422|429|500|502|503|504)\b/.exec(msg);
  if (httpMatch) {
    return Number(httpMatch[1]);
  }
  return null;
}

function isAbortOrTimeoutError(err: unknown): boolean {
  if (
    err instanceof Error &&
    (err.name === 'AbortError' ||
      err.name === 'TimeoutError' ||
      err.name === 'RequestTimeoutError' ||
      err.name === 'APIConnectionTimeoutError' ||
      err.name === 'APIUserAbortError' ||
      err.name === 'RequestAbortedError')
  ) {
    return true;
  }
  const msg = getCombinedErrorText(err);
  return /AbortError|TimeoutError|RequestTimeoutError|APIConnectionTimeoutError|APIUserAbortError|RequestAbortedError|timed out|ETIMEDOUT|UND_ERR_CONNECT_TIMEOUT|UND_ERR_HEADERS_TIMEOUT/i.test(
    msg
  );
}

function isInvalidApiKeyMessage(msg: string): boolean {
  return /API_KEY_INVALID|API key not valid|API_KEY_EXPIRED|KEY_INVALID|PERMISSION_DENIED/i.test(
    msg
  );
}

/**
 * Determines whether a Gemini failure warrants cooling down the current key
 * slot and immediately rotating to the next key in the pool.
 */
export function isRetryableGeminiError(err: unknown): boolean {
  if (isAbortOrTimeoutError(err)) {
    return true;
  }

  const msg = getCombinedErrorText(err);
  const status = extractErrorStatus(err);

  if (status === 404 || status === 422) {
    return false;
  }
  if (status === 400) {
    return isInvalidApiKeyMessage(msg);
  }
  if (
    status === 401 ||
    status === 403 ||
    status === 429 ||
    status === 500 ||
    status === 502 ||
    status === 503 ||
    status === 504
  ) {
    return true;
  }

  if (/INVALID_ARGUMENT/i.test(msg) && !isInvalidApiKeyMessage(msg)) {
    return false;
  }

  return /RESOURCE_EXHAUSTED|RATE_LIMIT|TOO_MANY_REQUESTS|QUOTA|quota exceeded|limit:\s*0|API_KEY_INVALID|API key not valid|PERMISSION_DENIED|UNAVAILABLE|OVERLOADED|APIConnectionError|ConnectionError|fetch failed|FETCH_ERROR|FAILED_TO_FETCH|ECONNRESET|ECONNREFUSED|ETIMEDOUT|EPIPE|EAI_AGAIN|socket hang ?up|UND_ERR_|NETWORK|TIMEOUT|EXCEEDED|\b429\b|\b503\b|\b500\b|\b403\b/i.test(
    msg
  );
}

export function isRateLimitOrAuthKeyError(err: unknown): boolean {
  if (isAbortOrTimeoutError(err)) return false;
  const status = extractErrorStatus(err);
  const msg = getCombinedErrorText(err);
  if (status === 401 || status === 403 || status === 429) return true;
  if (status === 400 && isInvalidApiKeyMessage(msg)) return true;
  return /RESOURCE_EXHAUSTED|RATE_LIMIT|TOO_MANY_REQUESTS|QUOTA|quota exceeded|limit:\s*0|API_KEY_INVALID|API key not valid|PERMISSION_DENIED|\b429\b/i.test(
    msg
  );
}

/**
 * Returns true for model-level capacity overload errors (HTTP 503 / UNAVAILABLE / OVERLOADED),
 * where retrying a different API key on the same model rarely helps and immediate
 * fallback to `gemini-3.5-flash-lite` is faster and more reliable.
 */
export function isModelOverloadError(err: unknown): boolean {
  if (isAbortOrTimeoutError(err)) return false;
  const status = extractErrorStatus(err);
  if (status === 503) return true;
  const msg = getCombinedErrorText(err);
  return /\b503\b|UNAVAILABLE|OVERLOADED/i.test(msg);
}

export function redactPotentialApiKeys(text: string): string {
  return text.replace(/AIza[0-9A-Za-z_-]{16,}/g, '[REDACTED_KEY]');
}

export function summarizeGeminiSlotError(
  err: unknown,
  attemptTimeoutMs?: number
): string {
  if (isAbortOrTimeoutError(err)) {
    const secs =
      typeof attemptTimeoutMs === 'number' && attemptTimeoutMs > 0
        ? Math.round(attemptTimeoutMs / 1000)
        : null;
    return secs ? `timeout ${secs}s` : 'timeout';
  }

  const status = extractErrorStatus(err);
  const msg = redactPotentialApiKeys(getCombinedErrorText(err));

  if (status === 429 || /RESOURCE_EXHAUSTED|quota exceeded|limit:\s*0/i.test(msg)) {
    if (/limit:\s*0/i.test(msg)) return '429 limit: 0';
    return '429 quota';
  }
  if (status === 403 || /PERMISSION_DENIED/i.test(msg)) {
    return '403 key/permission denied';
  }
  if (status === 401 || /API_KEY_INVALID|API key not valid/i.test(msg)) {
    return status ? `${status} invalid key` : 'invalid key';
  }
  if (status === 503 || /UNAVAILABLE|OVERLOADED/i.test(msg)) {
    return '503 unavailable';
  }
  if (status === 500) {
    return '500 internal error';
  }
  if (/ECONNRESET/i.test(msg)) {
    return 'fetch failed (ECONNRESET)';
  }
  if (/socket hang ?up/i.test(msg)) {
    return 'socket hang up';
  }
  if (/fetch failed/i.test(msg)) {
    return 'fetch failed';
  }
  const cleanMsg = msg.replace(/\s+/g, ' ').trim().slice(0, 80);
  if (status) {
    return cleanMsg ? `${status} ${cleanMsg}` : `HTTP ${status}`;
  }
  return cleanMsg || 'unknown error';
}

/**
 * Shared request options for `ai.interactions.create()`.
 * Disables the SDK's hidden internal retry loop (`maxRetries: 4` with
 * non-abortable backoff on 408/409/429/5XX) so our key-pool failover rotates
 * immediately on the real HTTP status instead of hanging until timeout.
 */
export function buildGeminiInteractionRequestOptions(
  signal: AbortSignal,
  timeoutMs: number
): {
  signal: AbortSignal;
  timeout_ms: number;
  retries: { strategy: 'none' };
} {
  return {
    signal,
    timeout_ms: timeoutMs,
    retries: { strategy: 'none' },
  };
}

export function createGeminiClient(apiKey: string, timeoutMs: number): GoogleGenAI {
  return new GoogleGenAI({
    apiKey,
    httpOptions: {
      headers: { 'User-Agent': 'aistudio-build' },
      timeout: timeoutMs,
      // Disable @google/genai's default 5-attempt exponential backoff on models.* calls
      retryOptions: { attempts: 1 },
    },
  });
}

async function runWithAbortTimeout<T>(
  work: (signal: AbortSignal) => Promise<T>,
  timeoutMs: number
): Promise<T> {
  const controller = new AbortController();
  let timer: ReturnType<typeof setTimeout> | undefined;

  const timeoutPromise = new Promise<never>((_resolve, reject) => {
    timer = setTimeout(() => {
      controller.abort();
      const abortErr = new Error(`Attempt timed out after ${timeoutMs}ms.`);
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

function invokeNonBlocking(fn: () => Promise<void> | void, context: string) {
  try {
    const maybePromise = fn();
    if (maybePromise && typeof (maybePromise as Promise<void>).catch === 'function') {
      (maybePromise as Promise<void>).catch((err) => {
        console.warn(
          `[gemini-keys] ${context} failed:`,
          err instanceof Error ? redactPotentialApiKeys(err.message) : String(err)
        );
      });
    }
  } catch (err) {
    console.warn(
      `[gemini-keys] ${context} threw:`,
      err instanceof Error ? redactPotentialApiKeys(err.message) : String(err)
    );
  }
}

export async function executeWithGeminiKeyFailover<T>(params: {
  keys: string[];
  dbActiveIndex?: number;
  dbCooldowns?: Record<string, number>;
  onWorkingIndexChange?: (
    newIndex: number,
    cooldowns: Record<string, number>
  ) => Promise<void> | void;
  onCooldownChange?: (
    cooldowns: Record<string, number>,
    currentIndex: number
  ) => Promise<void> | void;
  totalTimeoutMs: number;
  maxAttempts?: number;
  perAttemptTimeoutMs?: number;
  trackCooldowns?: boolean;
  /**
   * When true, only key/quota errors (429, 401, 403, API_KEY_INVALID) put a
   * slot on cooldown. Model-level 503/timeout/500 failures still rotate to the
   * next slot without penalizing healthy API keys.
   */
  coolDownOnlyKeyErrors?: boolean;
  /**
   * When true, stop rotating key slots immediately on a model-level 503 / UNAVAILABLE
   * error so `executeWithModelFallback` can fall back straight to `gemini-3.5-flash-lite`.
   */
  abortOnModelOverload?: boolean;
  model?: string;
  label?: string;
  createClient?: (apiKey: string, attemptTimeoutMs: number) => GoogleGenAI;
  run: (
    ai: GoogleGenAI,
    signal: AbortSignal,
    meta: {
      slot: number;
      slotIndex: number;
      totalKeys: number;
      attempt: number;
      attemptTimeoutMs: number;
    }
  ) => Promise<T>;
}): Promise<{
  result: T;
  ai: GoogleGenAI;
  slot: number;
  slotIndex: number;
  attemptsUsed: number;
}> {
  const {
    keys,
    dbActiveIndex,
    dbCooldowns,
    onWorkingIndexChange,
    onCooldownChange,
    totalTimeoutMs,
    maxAttempts = keys.length,
    perAttemptTimeoutMs = Math.min(DEFAULT_BATCH_PER_ATTEMPT_TIMEOUT_MS, totalTimeoutMs),
    trackCooldowns = true,
    coolDownOnlyKeyErrors = false,
    abortOnModelOverload = false,
    model,
    label = 'ai',
    createClient = createGeminiClient,
    run,
  } = params;

  if (keys.length === 0) {
    console.error(`[gemini-keys][${label}] No Gemini API keys loaded from env.`);
    throw new Error('GEMINI_API_KEY is not configured on the server.');
  }

  const now = Date.now();
  if (dbCooldowns) {
    hydrateGeminiCooldowns(dbCooldowns, keys.length, now);
  }

  const preferredStart =
    typeof dbActiveIndex === 'number' &&
    Number.isInteger(dbActiveIndex) &&
    dbActiveIndex >= 0 &&
    dbActiveIndex < keys.length
      ? dbActiveIndex
      : undefined;

  const { indices: orderedIndices, startIndex, cooledCount } = getOrderedKeySlotIndices(
    keys,
    preferredStart,
    now
  );

  const attempts = Math.max(1, Math.min(orderedIndices.length, maxAttempts));
  const deadline = now + Math.max(MIN_RETRY_BUDGET_MS, totalTimeoutMs);

  const modelTag = model ? ` [${model}]` : '';
  console.info(
    `[gemini-keys][${label}]${modelTag} Pool loaded: ${keys.length} key(s), preferred start slot ${startIndex}${
      cooledCount > 0 ? ` (${cooledCount} cooling)` : ''
    }, budget ${totalTimeoutMs}ms (per-attempt ${perAttemptTimeoutMs}ms)`
  );

  const slotErrors: GeminiSlotFailure[] = [];

  for (let i = 0; i < attempts; i++) {
    const remainingMs = deadline - Date.now();
    if (i > 0 && remainingMs < MIN_RETRY_BUDGET_MS) {
      console.warn(
        `[gemini-keys][${label}] Stopping failover early: remaining budget ${Math.max(
          0,
          remainingMs
        )}ms < ${MIN_RETRY_BUDGET_MS}ms`
      );
      break;
    }

    const attemptTimeoutMs = Math.max(
      50,
      Math.min(remainingMs, perAttemptTimeoutMs)
    );
    const slotIndex = orderedIndices[i];
    const key = keys[slotIndex];
    const ai = createClient(key, attemptTimeoutMs);

    console.info(
      `[gemini-keys][${label}] Attempting slot ${slotIndex} (${i + 1}/${attempts}, timeout ${attemptTimeoutMs}ms)`
    );
    const attemptStart = Date.now();

    try {
      const result = await runWithAbortTimeout(
        (signal) =>
          run(ai, signal, {
            slot: slotIndex + 1,
            slotIndex,
            totalKeys: keys.length,
            attempt: i + 1,
            attemptTimeoutMs,
          }),
        attemptTimeoutMs
      );
      const durationMs = Date.now() - attemptStart;

      const previousIndex = lastWorkingSlotIndex;
      lastWorkingSlotIndex = slotIndex;

      if (slotIndex !== startIndex || slotErrors.length > 0) {
        console.info(
          `[gemini-keys][${label}] Promoted working slot ${startIndex} -> ${slotIndex}`
        );
        recordGeminiKeyEvent({
          at: new Date().toISOString(),
          label,
          ...(model ? { model } : {}),
          slotIndex,
          outcome: 'promoted',
          status: 200,
          reason: `Promoted from slot ${startIndex} -> ${slotIndex}`,
          durationMs,
        });
        if (onWorkingIndexChange) {
          const snapshotCooldowns = exportGeminiSlotCooldowns();
          invokeNonBlocking(
            () => onWorkingIndexChange(slotIndex, snapshotCooldowns),
            'persist working key index'
          );
        }
      } else {
        if (previousIndex !== slotIndex && previousIndex !== null) {
          console.info(
            `[gemini-keys][${label}]${modelTag} Active working slot confirmed at ${slotIndex}`
          );
        }
        recordGeminiKeyEvent({
          at: new Date().toISOString(),
          label,
          ...(model ? { model } : {}),
          slotIndex,
          outcome: 'ok',
          status: 200,
          reason: 'OK',
          durationMs,
        });
      }

      return {
        result,
        ai,
        slot: slotIndex + 1,
        slotIndex,
        attemptsUsed: i + 1,
      };
    } catch (err) {
      const durationMs = Date.now() - attemptStart;
      const retryable = isRetryableGeminiError(err);
      const status = extractErrorStatus(err);
      const reason = summarizeGeminiSlotError(err, attemptTimeoutMs);
      const isKeyError = isRateLimitOrAuthKeyError(err);

      slotErrors.push({ slotIndex, reason, status, retryable });
      recordGeminiKeyEvent({
        at: new Date().toISOString(),
        label,
        ...(model ? { model } : {}),
        slotIndex,
        outcome: 'error',
        status,
        reason,
        durationMs,
      });

      if (retryable) {
        if (abortOnModelOverload && isModelOverloadError(err)) {
          console.warn(
            `[gemini-keys][${label}]${modelTag} Slot ${slotIndex} hit model overload (${reason}) — skipping extra key retries to fall back immediately`
          );
          break;
        }
        const shouldCoolSlot = trackCooldowns && (!coolDownOnlyKeyErrors || isKeyError);
        if (shouldCoolSlot) {
          const cooldownMs = isKeyError
            ? DEFAULT_RATE_LIMIT_COOLDOWN_MS
            : DEFAULT_TRANSIENT_COOLDOWN_MS;
          markGeminiSlotCooldown(slotIndex, cooldownMs, Date.now(), key);
          console.warn(
            `[gemini-keys][${label}]${modelTag} Slot ${slotIndex} failed (retryable): ${reason} — cooling ${Math.round(
              cooldownMs / 1000
            )}s`
          );
        } else {
          console.warn(
            `[gemini-keys][${label}]${modelTag} Slot ${slotIndex} failed (retryable): ${reason} — cooldown skipped`
          );
        }
      } else {
        console.warn(
          `[gemini-keys][${label}]${modelTag} Slot ${slotIndex} failed (non-retryable): ${reason}`
        );
        throw err;
      }
    }
  }

  if (trackCooldowns && onCooldownChange && slotErrors.some((e) => e.retryable)) {
    const snapshotCooldowns = exportGeminiSlotCooldowns();
    invokeNonBlocking(
      () => onCooldownChange(snapshotCooldowns, startIndex),
      'persist cooldowns'
    );
  }

  throw new GeminiKeyPoolExhaustedError(slotErrors, keys.length);
}

/**
 * Runs a Gemini request on `primaryModel`, and when `primaryModel` differs from
 * `fallbackModel` (default `gemini-3.5-flash-lite`), limits the primary phase to
 * `primaryMaxSlots` (2) at `primaryPerAttemptTimeoutMs` (20s) while reserving
 * `fallbackReserveMs` (9s) so the automatic fallback always has time to finish
 * cleanly within Vercel Hobby's 60s function limit.
 *
 * Model-level failures (503/timeout/500) during Phase 1 never cool down healthy
 * API key slots so the fallback pass gets the full healthy pool immediately.
 */
export async function executeWithModelFallback<T>(params: {
  primaryModel: string;
  fallbackModel?: string;
  keys: string[];
  dbActiveIndex?: number;
  dbCooldowns?: Record<string, number>;
  onWorkingIndexChange?: (
    newIndex: number,
    cooldowns: Record<string, number>
  ) => Promise<void> | void;
  onCooldownChange?: (
    cooldowns: Record<string, number>,
    currentIndex: number
  ) => Promise<void> | void;
  totalTimeoutMs: number;
  primaryMaxSlots?: number;
  primaryPerAttemptTimeoutMs?: number;
  fallbackReserveMs?: number;
  fallbackPerAttemptTimeoutMs?: number;
  sameModelPerAttemptTimeoutMs?: number;
  coolDownOnlyKeyErrors?: boolean;
  label?: string;
  createClient?: (apiKey: string, attemptTimeoutMs: number) => GoogleGenAI;
  run: (
    ai: GoogleGenAI,
    signal: AbortSignal,
    meta: {
      model: string;
      isFallback: boolean;
      slot: number;
      slotIndex: number;
      totalKeys: number;
      attempt: number;
      attemptTimeoutMs: number;
    }
  ) => Promise<T>;
}): Promise<{
  result: T;
  ai: GoogleGenAI;
  slot: number;
  slotIndex: number;
  attemptsUsed: number;
  modelUsed: string;
  primaryModel: string;
  fallbackUsed: boolean;
}> {
  const {
    primaryModel,
    fallbackModel = DEFAULT_FALLBACK_MODEL,
    keys,
    dbActiveIndex,
    dbCooldowns,
    onWorkingIndexChange,
    onCooldownChange,
    totalTimeoutMs,
    primaryMaxSlots = DEFAULT_PRIMARY_MODEL_MAX_SLOTS,
    primaryPerAttemptTimeoutMs,
    fallbackReserveMs,
    fallbackPerAttemptTimeoutMs,
    sameModelPerAttemptTimeoutMs,
    coolDownOnlyKeyErrors = false,
    label = 'ai',
    createClient,
    run,
  } = params;

  const cleanPrimary = primaryModel.trim() || fallbackModel;
  const cleanFallback = fallbackModel.trim() || DEFAULT_FALLBACK_MODEL;
  const profile = getModelTimeoutProfile(cleanPrimary);
  const resolvedPrimaryPerAttemptMs =
    primaryPerAttemptTimeoutMs ?? profile.primaryPerAttemptTimeoutMs;
  const resolvedFallbackReserveMs = fallbackReserveMs ?? profile.fallbackReserveMs;
  const resolvedFallbackPerAttemptMs =
    fallbackPerAttemptTimeoutMs ?? profile.fallbackPerAttemptTimeoutMs;
  const resolvedSameModelPerAttemptMs =
    sameModelPerAttemptTimeoutMs ?? profile.primaryPerAttemptTimeoutMs;

  // Already on fallback model: run single full-pool failover with caller-appropriate timeout
  if (cleanPrimary === cleanFallback) {
    const res = await executeWithGeminiKeyFailover({
      keys,
      dbActiveIndex,
      dbCooldowns,
      onWorkingIndexChange,
      onCooldownChange,
      totalTimeoutMs,
      perAttemptTimeoutMs: Math.min(resolvedSameModelPerAttemptMs, totalTimeoutMs),
      maxAttempts: keys.length,
      coolDownOnlyKeyErrors,
      model: cleanPrimary,
      label,
      createClient,
      run: (ai, signal, meta) =>
        run(ai, signal, { ...meta, model: cleanPrimary, isFallback: false }),
    });
    return {
      ...res,
      modelUsed: cleanPrimary,
      primaryModel: cleanPrimary,
      fallbackUsed: false,
    };
  }

  const startMs = Date.now();
  const safeTotalMs = Math.max(MIN_RETRY_BUDGET_MS, totalTimeoutMs);
  const deadline = startMs + safeTotalMs;
  const effectiveReserveMs =
    safeTotalMs >= resolvedFallbackReserveMs + MIN_RETRY_BUDGET_MS
      ? resolvedFallbackReserveMs
      : Math.min(resolvedFallbackReserveMs, Math.floor(safeTotalMs * 0.35));
  const primaryBudgetMs = Math.max(MIN_RETRY_BUDGET_MS, safeTotalMs - effectiveReserveMs);
  const primaryAttempts = Math.max(1, Math.min(keys.length, primaryMaxSlots));

  try {
    const res = await executeWithGeminiKeyFailover({
      keys,
      dbActiveIndex,
      dbCooldowns,
      onWorkingIndexChange,
      // Do not overwrite DB cooldowns during Phase 1 unless a key truly hit 429/401/403
      totalTimeoutMs: primaryBudgetMs,
      perAttemptTimeoutMs: Math.min(resolvedPrimaryPerAttemptMs, primaryBudgetMs),
      maxAttempts: primaryAttempts,
      coolDownOnlyKeyErrors: true,
      // 503 / UNAVAILABLE is model-wide congestion: fall back straight to lite
      abortOnModelOverload: true,
      model: cleanPrimary,
      label,
      createClient,
      run: (ai, signal, meta) =>
        run(ai, signal, { ...meta, model: cleanPrimary, isFallback: false }),
    });
    return {
      ...res,
      modelUsed: cleanPrimary,
      primaryModel: cleanPrimary,
      fallbackUsed: false,
    };
  } catch (primaryErr) {
    const primaryStatus = extractErrorStatus(primaryErr);
    const shouldFallback =
      primaryErr instanceof GeminiKeyPoolExhaustedError || primaryStatus === 404;

    if (!shouldFallback) {
      throw primaryErr;
    }

    const remainingMs = deadline - Date.now();
    if (remainingMs < MIN_RETRY_BUDGET_MS) {
      throw primaryErr;
    }

    const reasonSummary =
      primaryErr instanceof GeminiKeyPoolExhaustedError
        ? primaryErr.slotErrors.map((e) => `slot ${e.slotIndex}: ${e.reason}`).join(', ')
        : summarizeGeminiSlotError(primaryErr);

    console.warn(
      `[gemini-keys][${label}] Primary model ${cleanPrimary} failed (${reasonSummary}); falling back to ${cleanFallback} (${remainingMs}ms remaining)`
    );
    recordGeminiKeyEvent({
      at: new Date().toISOString(),
      label,
      model: cleanFallback,
      slotIndex:
        typeof dbActiveIndex === 'number' && dbActiveIndex >= 0 && dbActiveIndex < keys.length
          ? dbActiveIndex
          : 0,
      outcome: 'promoted',
      status: null,
      reason: `Fallback ${cleanPrimary} -> ${cleanFallback}`,
    });

    const fallbackRes = await executeWithGeminiKeyFailover({
      keys,
      dbActiveIndex,
      dbCooldowns,
      onWorkingIndexChange,
      onCooldownChange,
      totalTimeoutMs: remainingMs,
      perAttemptTimeoutMs: Math.min(resolvedFallbackPerAttemptMs, remainingMs),
      maxAttempts: keys.length,
      coolDownOnlyKeyErrors: false,
      model: cleanFallback,
      label: `${label}-fallback`,
      createClient,
      run: (ai, signal, meta) =>
        run(ai, signal, { ...meta, model: cleanFallback, isFallback: true }),
    });

    return {
      ...fallbackRes,
      modelUsed: cleanFallback,
      primaryModel: cleanPrimary,
      fallbackUsed: true,
    };
  }
}

export function resetGeminiKeyStateForTests(seedCursor = 0) {
  keyCooldownUntil.clear();
  slotCooldownUntil.clear();
  recentKeyEvents.length = 0;
  lastWorkingSlotIndex = null;
  rotationCursor = seedCursor;
}
