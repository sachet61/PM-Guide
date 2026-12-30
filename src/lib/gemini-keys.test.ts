import assert from 'node:assert/strict';
import test from 'node:test';
import type { GoogleGenAI } from '@google/genai';
import {
  executeWithGeminiKeyFailover,
  getRotatedGeminiKeys,
  isRetryableGeminiError,
  markGeminiKeyCooldown,
  parseGeminiApiKeys,
  redactPotentialApiKeys,
  resetGeminiKeyStateForTests,
} from './gemini-keys.ts';

test('parseGeminiApiKeys supports single key, comma-separated, JSON array, and dedupes placeholders', () => {
  assert.deepEqual(parseGeminiApiKeys('AIzaSingleKey123456', ''), [
    'AIzaSingleKey123456',
  ]);
  assert.deepEqual(
    parseGeminiApiKeys('["AIzaKeyOne111", "AIzaKeyTwo222", "AIzaKeyOne111"]', ''),
    ['AIzaKeyOne111', 'AIzaKeyTwo222']
  );
  assert.deepEqual(
    parseGeminiApiKeys('AIzaKeyA111, "AIzaKeyB222"\nAIzaKeyC333', 'AIzaKeyD444'),
    ['AIzaKeyA111', 'AIzaKeyB222', 'AIzaKeyC333', 'AIzaKeyD444']
  );
  assert.deepEqual(parseGeminiApiKeys('MY_GEMINI_API_KEY', ''), []);
});

test('getRotatedGeminiKeys rotates starting slot on each call and demotes cooled-down keys', () => {
  resetGeminiKeyStateForTests(0);
  const pool = ['key-1', 'key-2', 'key-3'];

  assert.deepEqual(getRotatedGeminiKeys(pool, 10_000), ['key-1', 'key-2', 'key-3']);
  assert.deepEqual(getRotatedGeminiKeys(pool, 10_001), ['key-2', 'key-3', 'key-1']);

  // Mark key-3 as rate-limited; next call starts at cursor=2 (key-3) so key-3 moves to end
  markGeminiKeyCooldown('key-3', 60_000, 10_002);
  assert.deepEqual(getRotatedGeminiKeys(pool, 10_003), ['key-1', 'key-2', 'key-3']);

  // After cooldown expires, key-3 rejoins healthy rotation
  assert.deepEqual(getRotatedGeminiKeys(pool, 80_000), ['key-1', 'key-2', 'key-3']);
  resetGeminiKeyStateForTests(0);
});

test('isRetryableGeminiError retries 429/503/403 but rejects 400 and AbortError', () => {
  assert.equal(isRetryableGeminiError(Object.assign(new Error('quota'), { status: 429 })), true);
  assert.equal(isRetryableGeminiError(Object.assign(new Error('overloaded'), { status: 503 })), true);
  assert.equal(isRetryableGeminiError(new Error('RESOURCE_EXHAUSTED')), true);
  assert.equal(isRetryableGeminiError(Object.assign(new Error('bad schema'), { status: 400 })), false);
  const abort = new Error('timeout');
  abort.name = 'AbortError';
  assert.equal(isRetryableGeminiError(abort), false);
});

test('executeWithGeminiKeyFailover switches keys on 429 and stops immediately on 400', async () => {
  resetGeminiKeyStateForTests(0);
  const usedKeys: string[] = [];

  const res = await executeWithGeminiKeyFailover({
    keys: ['key-alpha', 'key-beta', 'key-gamma'],
    totalTimeoutMs: 10_000,
    createClient: (apiKey) => ({ apiKey } as unknown as GoogleGenAI),
    run: async (ai) => {
      const k = (ai as unknown as { apiKey: string }).apiKey;
      usedKeys.push(k);
      if (k === 'key-alpha') {
        throw Object.assign(new Error('429 RESOURCE_EXHAUSTED'), { status: 429 });
      }
      return `ok-from-${k}`;
    },
  });

  assert.equal(res.result, 'ok-from-key-beta');
  assert.equal(res.attemptsUsed, 2);
  assert.deepEqual(usedKeys, ['key-alpha', 'key-beta']);

  // Next request rotates to slot 2 (key-beta), then slot 3 (key-gamma), skipping cooled key-alpha
  usedKeys.length = 0;
  const res2 = await executeWithGeminiKeyFailover({
    keys: ['key-alpha', 'key-beta', 'key-gamma'],
    totalTimeoutMs: 10_000,
    createClient: (apiKey) => ({ apiKey } as unknown as GoogleGenAI),
    run: async (ai) => {
      const k = (ai as unknown as { apiKey: string }).apiKey;
      usedKeys.push(k);
      return `ok-from-${k}`;
    },
  });
  assert.equal(res2.result, 'ok-from-key-beta');
  assert.deepEqual(usedKeys, ['key-beta']);

  usedKeys.length = 0;
  const res3 = await executeWithGeminiKeyFailover({
    keys: ['key-alpha', 'key-beta', 'key-gamma'],
    totalTimeoutMs: 10_000,
    createClient: (apiKey) => ({ apiKey } as unknown as GoogleGenAI),
    run: async (ai) => {
      const k = (ai as unknown as { apiKey: string }).apiKey;
      usedKeys.push(k);
      return `ok-from-${k}`;
    },
  });
  assert.equal(res3.result, 'ok-from-key-gamma');
  assert.deepEqual(usedKeys, ['key-gamma']);

  // 400 errors must NOT waste other keys
  usedKeys.length = 0;
  await assert.rejects(
    executeWithGeminiKeyFailover({
      keys: ['key-alpha', 'key-beta', 'key-gamma'],
      totalTimeoutMs: 10_000,
      createClient: (apiKey) => ({ apiKey } as unknown as GoogleGenAI),
      run: async (ai) => {
        const k = (ai as unknown as { apiKey: string }).apiKey;
        usedKeys.push(k);
        throw Object.assign(new Error('INVALID_ARGUMENT'), { status: 400 });
      },
    }),
    /INVALID_ARGUMENT/
  );
  assert.equal(usedKeys.length, 1);
  resetGeminiKeyStateForTests(0);
});

test('redactPotentialApiKeys masks AIza tokens in error strings', () => {
  assert.equal(
    redactPotentialApiKeys('Error using key AIzaSyD1234567890abcdefghijklmnop failed'),
    'Error using key [REDACTED_KEY] failed'
  );
});
