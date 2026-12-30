import { GoogleGenAI } from '@google/genai';
import crypto from 'node:crypto';

const PLACEHOLDER_KEYS = new Set([
  'MY_GEMINI_API_KEY',
  'YOUR_GEMINI_API_KEY',
  'GEMINI_API_KEY',
  'REPLACE_ME',
  'CHANGE_ME',
]);

const DEFAULT_RATE_LIMIT_COOLDOWN_MS = 60_000;
const DEFAULT_TRANSIENT_COOLDOWN_MS = 15_000;
const MIN_RETRY_BUDGET_MS = 2_500;
const MAX_KEY_SLOTS_TRACKED = 128;

// Randomize starting cursor on cold start so stateless serverless instances
// distribute traffic across keys instead of always hitting slot #1 first.
let rotationCursor = Math.floor(Math.random() * 10_000);
const keyCooldownUntil = new Map<string, number>();

function digestKey(apiKey: string): string {
  return crypto.createHash('sha256').update(apiKey).digest('hex').slice(0, 16);
}

function cleanSingleToken(raw: string): string {
  let token = raw.trim();
  if (
    (token.startsWith('"') && token.endsWith('"')) ||
    (token.startsWith("'") && token.endsWith("'"))
  ) {
    token = token.slice(1, -1).trim();
  }
  if (!token || PLACEHOLDER_KEYS.has(token.toUpperCase())) {
    return '';
  }
  return token;
}

function extractTokensFromRaw(raw: string | undefined): string[] {
  const trimmed = (raw ?? '').trim();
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
      // Fall through to bracket-stripped delimiter parsing if user omitted strict JSON quotes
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

/**
 * Parses one or many Gemini API keys from GEMINI_API_KEY and optional GEMINI_API_KEYS.
 * Supports:
 * - Single key: "AIza..."
 * - Comma / newline separated: "AIzaKey1,AIzaKey2"
 * - JSON array: '["AIzaKey1","AIzaKey2"]'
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

export function getRotatedGeminiKeys(keys: string[], now = Date.now()): string[] {
  if (keys.length <= 1) return [...keys];
  pruneCooldownMap(now);

  const start = rotationCursor % keys.length;
  rotationCursor = (rotationCursor + 1) % 1_000_000;

  const rotated = [...keys.slice(start), ...keys.slice(0, start)];
  const healthy: string[] = [];
  const cooling: Array<{ key: string; until: number }> = [];

  for (const key of rotated) {
    const until = keyCooldownUntil.get(digestKey(key)) ?? 0;
    if (until <= now) {
      healthy.push(key);
    } else {
      cooling.push({ key, until });
    }
  }

  // If all keys are temporarily in cooldown, try the ones whose cooldown expires soonest.
  cooling.sort((a, b) => a.until - b.until);
  return [...healthy, ...cooling.map((item) => item.key)];
}

export function extractErrorStatus(err: unknown): number | null {
  if (typeof err !== 'object' || err === null) return null;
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
  return null;
}

export function isRetryableGeminiError(err: unknown): boolean {
  if (err instanceof Error && err.name === 'AbortError') {
    return false;
  }

  const status = extractErrorStatus(err);
  if (status === 400 || status === 404 || status === 422) {
    return false;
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

  const msg = err instanceof Error ? err.message : String(err);
  if (/INVALID_ARGUMENT/i.test(msg)) return false;

  return /RESOURCE_EXHAUSTED|RATE_LIMIT|TOO_MANY_REQUESTS|QUOTA|API_KEY_INVALID|API key not valid|PERMISSION_DENIED|UNAVAILABLE|OVERLOADED|FETCH_ERROR|FAILED_TO_FETCH|NETWORK|TIMEOUT|LIMIT|EXCEEDED|\b429\b|\b503\b/i.test(
    msg
  );
}

export function isRateLimitOrAuthKeyError(err: unknown): boolean {
  const status = extractErrorStatus(err);
  if (status === 401 || status === 403 || status === 429) return true;
  const msg = err instanceof Error ? err.message : String(err);
  return /RESOURCE_EXHAUSTED|RATE_LIMIT|TOO_MANY_REQUESTS|QUOTA|API_KEY_INVALID|API key not valid|PERMISSION_DENIED|\b429\b/i.test(
    msg
  );
}

export function redactPotentialApiKeys(text: string): string {
  return text.replace(/AIza[0-9A-Za-z_-]{16,}/g, '[REDACTED_KEY]');
}

export function createGeminiClient(apiKey: string, timeoutMs: number): GoogleGenAI {
  return new GoogleGenAI({
    apiKey,
    httpOptions: {
      headers: { 'User-Agent': 'aistudio-build' },
      timeout: timeoutMs,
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

export async function executeWithGeminiKeyFailover<T>(params: {
  keys: string[];
  preorderedKeys?: string[];
  totalTimeoutMs: number;
  maxAttempts?: number;
  perAttemptTimeoutMs?: number;
  createClient?: (apiKey: string, attemptTimeoutMs: number) => GoogleGenAI;
  run: (
    ai: GoogleGenAI,
    signal: AbortSignal,
    meta: { slot: number; totalKeys: number; attempt: number }
  ) => Promise<T>;
}): Promise<{
  result: T;
  ai: GoogleGenAI;
  slot: number;
  attemptsUsed: number;
}> {
  const {
    keys,
    preorderedKeys,
    totalTimeoutMs,
    maxAttempts = keys.length,
    perAttemptTimeoutMs = Math.max(4_000, Math.floor(totalTimeoutMs / Math.max(1, keys.length))),
    createClient = createGeminiClient,
    run,
  } = params;

  if (keys.length === 0) {
    throw new Error('GEMINI_API_KEY is not configured on the server.');
  }

  const ordered = preorderedKeys && preorderedKeys.length > 0
    ? preorderedKeys
    : getRotatedGeminiKeys(keys);
  const attempts = Math.max(1, Math.min(ordered.length, maxAttempts));
  const deadline = Date.now() + Math.max(3_000, totalTimeoutMs);

  let lastErr: unknown;

  for (let i = 0; i < attempts; i++) {
    const remainingMs = deadline - Date.now();
    if (i > 0 && remainingMs < MIN_RETRY_BUDGET_MS) {
      break;
    }

    const attemptTimeoutMs = Math.max(
      MIN_RETRY_BUDGET_MS,
      Math.min(remainingMs, perAttemptTimeoutMs)
    );
    const key = ordered[i];
    const slot = keys.indexOf(key) + 1;
    const ai = createClient(key, attemptTimeoutMs);

    try {
      const result = await runWithAbortTimeout(
        (signal) =>
          run(ai, signal, {
            slot: slot > 0 ? slot : i + 1,
            totalKeys: keys.length,
            attempt: i + 1,
          }),
        attemptTimeoutMs
      );
      return {
        result,
        ai,
        slot: slot > 0 ? slot : i + 1,
        attemptsUsed: i + 1,
      };
    } catch (err) {
      lastErr = err;
      const retryable = isRetryableGeminiError(err);
      if (retryable) {
        markGeminiKeyCooldown(
          key,
          isRateLimitOrAuthKeyError(err)
            ? DEFAULT_RATE_LIMIT_COOLDOWN_MS
            : DEFAULT_TRANSIENT_COOLDOWN_MS
        );
      }
      if (!retryable || i + 1 >= attempts) {
        throw err;
      }
    }
  }

  throw lastErr instanceof Error ? lastErr : new Error('Gemini request failed.');
}

export function resetGeminiKeyStateForTests(seedCursor = 0) {
  keyCooldownUntil.clear();
  rotationCursor = seedCursor;
}
