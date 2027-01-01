import assert from 'node:assert/strict';
import test from 'node:test';
import type { GoogleGenAI } from '@google/genai';
import type { SupabaseClient } from '@supabase/supabase-js';
import {
  GeminiKeyPoolExhaustedError,
  buildGeminiInteractionRequestOptions,
  createGeminiClient,
  executeWithGeminiKeyFailover,
  executeWithModelFallback,
  getGeminiKeyRuntimeSnapshot,
  getModelTimeoutProfile,
  getOrderedKeySlotIndices,
  getRotatedGeminiKeys,
  isRetryableGeminiError,
  markGeminiKeyCooldown,
  markGeminiSlotCooldown,
  maskApiKeyForDisplay,
  parseGeminiApiKeySlots,
  parseGeminiApiKeys,
  redactPotentialApiKeys,
  resetGeminiKeyStateForTests,
} from './gemini-keys.ts';
import {
  DB_LOOKUP_TIMEOUT_MS,
  getWorkingAiKeyIndexFromDb,
  getWorkingAiKeyStateFromDb,
  setWorkingAiKeyIndexInDb,
} from './gemini-keys-db.ts';
import { getGenerationConfigForModel } from './whatsapp-batch.ts';

test('parseGeminiApiKeys merges GEMINI_API_KEY + JSON array GEMINI_API_KEYS, strips quotes, ignores placeholders, and dedupes', () => {
  assert.deepEqual(parseGeminiApiKeys('AIzaSingleKey123456', ''), [
    'AIzaSingleKey123456',
  ]);
  assert.deepEqual(
    parseGeminiApiKeys('["AIzaKeyOne111", "AIzaKeyTwo222", "AIzaKeyOne111"]', ''),
    ['AIzaKeyOne111', 'AIzaKeyTwo222']
  );
  assert.deepEqual(
    parseGeminiApiKeys(
      '  "AIzaKeyA111"  ',
      '\'["AIzaKeyB222", "AIzaKeyA111", "YOUR_GEMINI_API_KEY", "", "AIzaKeyC333"]\''
    ),
    ['AIzaKeyA111', 'AIzaKeyB222', 'AIzaKeyC333']
  );
  assert.deepEqual(
    parseGeminiApiKeys('AIzaKeyA111, "AIzaKeyB222"\nAIzaKeyC333', 'AIzaKeyD444'),
    ['AIzaKeyA111', 'AIzaKeyB222', 'AIzaKeyC333', 'AIzaKeyD444']
  );
  assert.deepEqual(parseGeminiApiKeys('MY_GEMINI_API_KEY', 'REPLACE_ME, ""'), []);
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

test('isRetryableGeminiError retries 429/503/500/403/quota/network/AbortError and rejects 400 INVALID_ARGUMENT/404', () => {
  assert.equal(isRetryableGeminiError(Object.assign(new Error('quota'), { status: 429 })), true);
  assert.equal(isRetryableGeminiError(Object.assign(new Error('overloaded'), { status: 503 })), true);
  assert.equal(isRetryableGeminiError(Object.assign(new Error('server error'), { status: 500 })), true);
  assert.equal(isRetryableGeminiError(Object.assign(new Error('revoked'), { status: 403 })), true);
  assert.equal(isRetryableGeminiError(new Error('RESOURCE_EXHAUSTED')), true);
  assert.equal(isRetryableGeminiError(new Error('Quota exceeded: limit: 0')), true);

  const networkErr = new TypeError('fetch failed', {
    cause: Object.assign(new Error('read ECONNRESET'), { code: 'ECONNRESET' }),
  });
  assert.equal(isRetryableGeminiError(networkErr), true);
  assert.equal(isRetryableGeminiError(new Error('socket hang up')), true);
  assert.equal(isRetryableGeminiError(new Error('connect ETIMEDOUT')), true);

  const abort = new Error('Attempt timed out after 14000ms.');
  abort.name = 'AbortError';
  assert.equal(isRetryableGeminiError(abort), true);

  assert.equal(
    isRetryableGeminiError(Object.assign(new Error('API_KEY_INVALID'), { status: 400 })),
    true
  );
  assert.equal(
    isRetryableGeminiError(Object.assign(new Error('INVALID_ARGUMENT bad schema'), { status: 400 })),
    false
  );
  assert.equal(isRetryableGeminiError(Object.assign(new Error('not found'), { status: 404 })), false);
});

test('executeWithGeminiKeyFailover starts at DB-persisted working index and skips cooled slots', async () => {
  resetGeminiKeyStateForTests(0);
  const usedSlots: number[] = [];

  const res = await executeWithGeminiKeyFailover({
    keys: ['key-0', 'key-1', 'key-2', 'key-3'],
    dbActiveIndex: 2,
    totalTimeoutMs: 10_000,
    perAttemptTimeoutMs: 4_000,
    createClient: (apiKey) => ({ apiKey } as unknown as GoogleGenAI),
    run: async (_ai, _signal, meta) => {
      usedSlots.push(meta.slotIndex);
      return `ok-${meta.slotIndex}`;
    },
  });

  assert.equal(res.slotIndex, 2);
  assert.equal(res.result, 'ok-2');
  assert.deepEqual(usedSlots, [2]);

  // If slot 2 is cooled down, DB index 2 must STILL be skipped in favor of next healthy slot (3)
  markGeminiSlotCooldown(2, 60_000, Date.now(), 'key-2');
  usedSlots.length = 0;
  const res2 = await executeWithGeminiKeyFailover({
    keys: ['key-0', 'key-1', 'key-2', 'key-3'],
    dbActiveIndex: 2,
    totalTimeoutMs: 10_000,
    perAttemptTimeoutMs: 4_000,
    createClient: (apiKey) => ({ apiKey } as unknown as GoogleGenAI),
    run: async (_ai, _signal, meta) => {
      usedSlots.push(meta.slotIndex);
      return `ok-${meta.slotIndex}`;
    },
  });

  assert.equal(res2.slotIndex, 3);
  assert.deepEqual(usedSlots, [3]);
  resetGeminiKeyStateForTests(0);
});

test('executeWithGeminiKeyFailover rotates on 429, RESOURCE_EXHAUSTED, fetch failed, and per-key timeout, promoting working index non-blockingly', async () => {
  resetGeminiKeyStateForTests(0);
  const usedKeys: string[] = [];
  let promotedTo: number | null = null;
  let dbWriteCompleted = false;

  const start = Date.now();
  const res = await executeWithGeminiKeyFailover({
    keys: ['key-alpha', 'key-beta', 'key-gamma', 'key-delta'],
    dbActiveIndex: 0,
    totalTimeoutMs: 10_000,
    perAttemptTimeoutMs: 120,
    onWorkingIndexChange: async (newIndex) => {
      promotedTo = newIndex;
      // Intentionally hang longer than test timeout to prove promotion is NON-BLOCKING
      await new Promise((resolve) => setTimeout(resolve, 250));
      dbWriteCompleted = true;
    },
    createClient: (apiKey) => ({ apiKey } as unknown as GoogleGenAI),
    run: async (ai, signal) => {
      const k = (ai as unknown as { apiKey: string }).apiKey;
      usedKeys.push(k);
      if (k === 'key-alpha') {
        throw Object.assign(new Error('429 RESOURCE_EXHAUSTED'), { status: 429 });
      }
      if (k === 'key-beta') {
        throw new TypeError('fetch failed', {
          cause: Object.assign(new Error('ECONNRESET'), { code: 'ECONNRESET' }),
        });
      }
      if (k === 'key-gamma') {
        // Simulate a hanging key that respects AbortSignal
        return await new Promise<string>((_resolve, reject) => {
          signal.addEventListener('abort', () => {
            const err = new Error('aborted');
            err.name = 'AbortError';
            reject(err);
          });
        });
      }
      return `ok-from-${k}`;
    },
  });
  const elapsed = Date.now() - start;

  assert.equal(res.result, 'ok-from-key-delta');
  assert.equal(res.slotIndex, 3);
  assert.equal(res.attemptsUsed, 4);
  assert.deepEqual(usedKeys, ['key-alpha', 'key-beta', 'key-gamma', 'key-delta']);
  assert.equal(promotedTo, 3);
  // Must return immediately without waiting for the 250ms DB write
  assert.equal(dbWriteCompleted, false);
  assert.ok(elapsed < 1_000, `Expected fast non-blocking return, got ${elapsed}ms`);

  // 400 INVALID_ARGUMENT must NOT waste other keys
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

test('executeWithGeminiKeyFailover stops rotating cleanly at overall deadline and reports per-slot failure details', async () => {
  resetGeminiKeyStateForTests(0);
  const usedSlots: number[] = [];

  await assert.rejects(
    executeWithGeminiKeyFailover({
      keys: ['key-0', 'key-1', 'key-2'],
      dbActiveIndex: 0,
      totalTimeoutMs: 2_600,
      perAttemptTimeoutMs: 1_000,
      createClient: (apiKey) => ({ apiKey } as unknown as GoogleGenAI),
      run: async (_ai, signal, meta) => {
        usedSlots.push(meta.slotIndex);
        if (meta.slotIndex === 0) {
          throw Object.assign(new Error('RESOURCE_EXHAUSTED quota'), { status: 429 });
        }
        return await new Promise<string>((_resolve, reject) => {
          signal.addEventListener('abort', () => {
            const err = new Error('timed out');
            err.name = 'AbortError';
            reject(err);
          });
        });
      },
    }),
    (err: unknown) => {
      assert.ok(err instanceof GeminiKeyPoolExhaustedError);
      assert.match(err.message, /slot 0: 429 quota/);
      assert.match(err.message, /slot 1: timeout/);
      assert.equal(err.status, 429);
      return true;
    }
  );

  // Remaining budget after slot 0 (instant) + slot 1 (1000ms) is ~1600ms (< 2000ms MIN_RETRY_BUDGET_MS),
  // so slot 2 is skipped cleanly before deadline overrun.
  assert.deepEqual(usedSlots, [0, 1]);
  resetGeminiKeyStateForTests(0);
});

test('getWorkingAiKeyIndexFromDb aborts and falls back to 0 when Supabase hangs past 1500ms', async () => {
  let aborted = false;
  const hangingSb = {
    from: () => ({
      select: () => ({
        eq: () => ({
          abortSignal: (signal: AbortSignal) => {
            signal.addEventListener('abort', () => {
              aborted = true;
            });
            return {
              maybeSingle: () =>
                new Promise(() => {
                  // Hang forever
                }),
            };
          },
        }),
      }),
    }),
  } as unknown as SupabaseClient;

  const start = Date.now();
  const idx = await getWorkingAiKeyIndexFromDb(hangingSb, 3, DB_LOOKUP_TIMEOUT_MS);
  const elapsed = Date.now() - start;

  assert.equal(idx, 0);
  assert.equal(aborted, true);
  assert.ok(
    elapsed >= 1_400 && elapsed < 2_500,
    `Expected ~1500ms timeout fallback, got ${elapsed}ms`
  );

  // Verify healthy DB response parses activeIndex and active cooldowns
  const future = Date.now() + 60_000;
  const healthySb = {
    from: () => ({
      select: () => ({
        eq: () => ({
          abortSignal: () => ({
            maybeSingle: async () => ({
              data: {
                setting_value: {
                  activeIndex: 2,
                  cooldowns: { '0': future, '1': Date.now() - 5_000 },
                },
              },
              error: null,
            }),
          }),
        }),
      }),
      upsert: () => ({
        abortSignal: (signal: AbortSignal) =>
          new Promise((resolve) => {
            signal.addEventListener('abort', () => resolve({ error: { message: 'aborted' } }));
          }),
      }),
    }),
  } as unknown as SupabaseClient;

  const state = await getWorkingAiKeyStateFromDb(healthySb, 3);
  assert.equal(state.activeIndex, 2);
  assert.deepEqual(state.cooldowns, { '0': future });
  assert.equal(state.source, 'db');

  // Verify write timeout also settles quickly without throwing
  const writeStart = Date.now();
  await setWorkingAiKeyIndexInDb(healthySb, 2, 3, { '0': future }, 100);
  assert.ok(Date.now() - writeStart < 500);
});

test('redactPotentialApiKeys masks AIza tokens in error strings', () => {
  assert.equal(
    redactPotentialApiKeys('Error using key AIzaSyD1234567890abcdefghijklmnop failed'),
    'Error using key [REDACTED_KEY] failed'
  );
});

test('parseGeminiApiKeys parses 7 total keys (1 in GEMINI_API_KEY + 6 in GEMINI_API_KEYS) and disables SDK retries', () => {
  const keys = parseGeminiApiKeys(
    'AIzaPrimaryKey000001',
    JSON.stringify([
      'AIzaExtraKey0000002',
      'AIzaExtraKey0000003',
      'AIzaExtraKey0000004',
      'AIzaExtraKey0000005',
      'AIzaExtraKey0000006',
      'AIzaExtraKey0000007',
    ])
  );
  assert.equal(keys.length, 7);

  const slots = parseGeminiApiKeySlots(
    'AIzaPrimaryKey000001',
    JSON.stringify([
      'AIzaExtraKey0000002',
      'AIzaPrimaryKey000001',
      'AIzaExtraKey0000003',
    ])
  );
  assert.deepEqual(slots, [
    { slotIndex: 0, source: 'GEMINI_API_KEY', maskedKey: '••••0001' },
    { slotIndex: 1, source: 'GEMINI_API_KEYS[0]', maskedKey: '••••0002' },
    { slotIndex: 2, source: 'GEMINI_API_KEYS[2]', maskedKey: '••••0003' },
  ]);
  assert.equal(maskApiKeyForDisplay('short'), '••••hort');
  assert.equal(maskApiKeyForDisplay('abc'), '••••');

  const controller = new AbortController();
  const opts = buildGeminiInteractionRequestOptions(controller.signal, 10_000);
  assert.equal(opts.signal, controller.signal);
  assert.equal(opts.timeout_ms, 10_000);
  assert.deepEqual(opts.retries, { strategy: 'none' });

  // Smoke-check client construction with retryOptions: { attempts: 1 }
  const client = createGeminiClient('AIzaPrimaryKey000001', 10_000);
  assert.ok(client);
});

test('executeWithGeminiKeyFailover reports X of Y tried when deadline stops early, forwards attemptTimeoutMs, and honors trackCooldowns: false', async () => {
  resetGeminiKeyStateForTests(0);
  const sevenKeys = ['k0', 'k1', 'k2', 'k3', 'k4', 'k5', 'k6'];
  const seenTimeouts: number[] = [];
  let cooldownCallbackCalled = false;

  await assert.rejects(
    executeWithGeminiKeyFailover({
      keys: sevenKeys,
      dbActiveIndex: 0,
      totalTimeoutMs: 2_600,
      perAttemptTimeoutMs: 1_000,
      trackCooldowns: false,
      onCooldownChange: () => {
        cooldownCallbackCalled = true;
      },
      createClient: (apiKey) => ({ apiKey } as unknown as GoogleGenAI),
      run: async (_ai, signal, meta) => {
        seenTimeouts.push(meta.attemptTimeoutMs);
        if (meta.slotIndex === 0) {
          throw Object.assign(new Error('429 RESOURCE_EXHAUSTED'), { status: 429 });
        }
        return await new Promise<string>((_resolve, reject) => {
          signal.addEventListener('abort', () => {
            const err = new Error('timed out');
            err.name = 'APIUserAbortError';
            reject(err);
          });
        });
      },
    }),
    (err: unknown) => {
      assert.ok(err instanceof GeminiKeyPoolExhaustedError);
      assert.equal(err.totalKeys, 7);
      assert.match(err.message, /2 of 7 tried:/);
      assert.match(err.message, /slot 0: 429 quota/);
      assert.match(err.message, /slot 1: timeout/);
      return true;
    }
  );

  assert.equal(cooldownCallbackCalled, false);
  assert.equal(seenTimeouts.length, 2);
  assert.ok(seenTimeouts[0] === 1_000);
  assert.equal(getOrderedKeySlotIndices(sevenKeys, 0).cooledCount, 0);

  const snapshot = getGeminiKeyRuntimeSnapshot(sevenKeys.length);
  assert.equal(snapshot.recentEvents.length, 2);
  assert.equal(snapshot.recentEvents[0].outcome, 'error');
  assert.equal(snapshot.recentEvents[1].slotIndex, 0);
  assert.match(snapshot.recentEvents[1].reason, /429 quota/);
  resetGeminiKeyStateForTests(0);
});

test('getGenerationConfigForModel uses minimal for helium/lite, low for hydrogen, and omits for latest aliases', () => {
  assert.deepEqual(getGenerationConfigForModel('gemini-3.5-flash-lite'), {
    thinking_level: 'minimal',
  });
  assert.deepEqual(getGenerationConfigForModel('gemini-helium'), {
    thinking_level: 'minimal',
  });
  assert.deepEqual(getGenerationConfigForModel('gemini-4-hydrogen'), {
    thinking_level: 'low',
  });
  assert.equal(getGenerationConfigForModel('gemini-flash-lite-latest'), undefined);
  assert.equal(getGenerationConfigForModel('gemini-flash-latest'), undefined);
});

test('getModelTimeoutProfile assigns longer budgets to reasoning and floating -latest models', () => {
  const lite = getModelTimeoutProfile('gemini-3.5-flash-lite');
  const liteLatest = getModelTimeoutProfile('gemini-flash-lite-latest');
  const helium = getModelTimeoutProfile('gemini-helium');
  const flashLatest = getModelTimeoutProfile('gemini-flash-latest');
  const hydrogen = getModelTimeoutProfile('gemini-4-hydrogen');

  assert.equal(lite.primaryPerAttemptTimeoutMs, 18_000);
  assert.equal(lite.probeTimeoutMs, 8_000);
  assert.ok(liteLatest.primaryPerAttemptTimeoutMs > lite.primaryPerAttemptTimeoutMs);
  assert.ok(helium.primaryPerAttemptTimeoutMs > liteLatest.primaryPerAttemptTimeoutMs);
  assert.ok(flashLatest.primaryPerAttemptTimeoutMs > helium.primaryPerAttemptTimeoutMs);
  assert.equal(hydrogen.primaryPerAttemptTimeoutMs, 30_000);
  assert.ok(hydrogen.probeTimeoutMs >= 18_000);
  assert.ok(hydrogen.fallbackReserveMs >= 15_000);
});

test('executeWithModelFallback falls back immediately to gemini-3.5-flash-lite on first-slot 503 without retrying another key', async () => {
  resetGeminiKeyStateForTests(0);
  const calls: Array<{ model: string; slotIndex: number; attemptTimeoutMs: number; isFallback: boolean }> = [];
  const pool = ['k0', 'k1', 'k2'];

  const res = await executeWithModelFallback({
    primaryModel: 'gemini-4-hydrogen',
    keys: pool,
    dbActiveIndex: 0,
    totalTimeoutMs: 52_000,
    label: 'chat',
    createClient: (apiKey) => ({ apiKey } as unknown as GoogleGenAI),
    run: async (_ai, _signal, meta) => {
      calls.push({
        model: meta.model,
        slotIndex: meta.slotIndex,
        attemptTimeoutMs: meta.attemptTimeoutMs,
        isFallback: meta.isFallback,
      });
      if (!meta.isFallback) {
        throw Object.assign(new Error('503 UNAVAILABLE'), { status: 503 });
      }
      return `recovered-by-${meta.model}-slot-${meta.slotIndex}`;
    },
  });

  assert.equal(res.result, 'recovered-by-gemini-3.5-flash-lite-slot-0');
  assert.equal(res.modelUsed, 'gemini-3.5-flash-lite');
  assert.equal(res.primaryModel, 'gemini-4-hydrogen');
  assert.equal(res.fallbackUsed, true);
  assert.equal(calls.length, 2);
  assert.equal(calls[0].model, 'gemini-4-hydrogen');
  assert.equal(calls[0].slotIndex, 0);
  assert.equal(calls[0].attemptTimeoutMs, 30_000);
  assert.equal(calls[1].model, 'gemini-3.5-flash-lite');
  assert.equal(calls[1].slotIndex, 0);
  assert.equal(calls[1].isFallback, true);

  const runtime = getGeminiKeyRuntimeSnapshot(pool.length);
  assert.equal(runtime.activeCooldowns['0'], undefined);
  resetGeminiKeyStateForTests(0);
});

test('executeWithModelFallback retries slot on 429, cools only 429 slot, skips cooldown and stops primary on 503, and falls back to gemini-3.5-flash-lite', async () => {
  resetGeminiKeyStateForTests(0);
  const calls: Array<{ model: string; slotIndex: number; attemptTimeoutMs: number; isFallback: boolean }> = [];
  const pool = ['k0', 'k1', 'k2', 'k3', 'k4', 'k5', 'k6'];

  const res = await executeWithModelFallback({
    primaryModel: 'gemini-4-hydrogen',
    keys: pool,
    dbActiveIndex: 0,
    totalTimeoutMs: 52_000,
    label: 'chat',
    createClient: (apiKey) => ({ apiKey } as unknown as GoogleGenAI),
    run: async (_ai, _signal, meta) => {
      calls.push({
        model: meta.model,
        slotIndex: meta.slotIndex,
        attemptTimeoutMs: meta.attemptTimeoutMs,
        isFallback: meta.isFallback,
      });
      if (!meta.isFallback) {
        if (meta.slotIndex === 0) {
          throw Object.assign(new Error('429 RESOURCE_EXHAUSTED'), { status: 429 });
        }
        throw Object.assign(new Error('503 UNAVAILABLE'), { status: 503 });
      }
      // On fallback, slot 0 (429) MUST be skipped while slot 1 (503) MUST remain healthy and be tried immediately.
      return `answered-by-${meta.model}-slot-${meta.slotIndex}`;
    },
  });

  assert.equal(res.result, 'answered-by-gemini-3.5-flash-lite-slot-1');
  assert.equal(res.modelUsed, 'gemini-3.5-flash-lite');
  assert.equal(res.primaryModel, 'gemini-4-hydrogen');
  assert.equal(res.fallbackUsed, true);

  assert.equal(calls.length, 3);
  assert.equal(calls[0].model, 'gemini-4-hydrogen');
  assert.equal(calls[0].slotIndex, 0);
  assert.equal(calls[0].attemptTimeoutMs, 30_000);
  assert.equal(calls[1].model, 'gemini-4-hydrogen');
  assert.equal(calls[1].slotIndex, 1);
  assert.equal(calls[1].attemptTimeoutMs, 30_000);
  assert.equal(calls[2].model, 'gemini-3.5-flash-lite');
  assert.equal(calls[2].slotIndex, 1);
  assert.equal(calls[2].isFallback, true);

  // Only slot 0 (429) should be cooling; slot 1 (503) must remain healthy
  const runtime = getGeminiKeyRuntimeSnapshot(pool.length);
  assert.ok(typeof runtime.activeCooldowns['0'] === 'string' || typeof runtime.activeCooldowns['0'] === 'number');
  assert.equal(runtime.activeCooldowns['1'], undefined);
  assert.ok(runtime.recentEvents.some((e) => /Fallback gemini-4-hydrogen -> gemini-3\.5-flash-lite/.test(e.reason)));
  assert.ok(runtime.recentEvents.some((e) => e.model === 'gemini-4-hydrogen'));
  assert.ok(runtime.recentEvents.some((e) => e.model === 'gemini-3.5-flash-lite'));

  resetGeminiKeyStateForTests(0);
});

test('executeWithModelFallback guarantees reserve time for fallback after two slow primary attempts and skips fallback when already on lite', async () => {
  resetGeminiKeyStateForTests(0);
  const calls: Array<{ model: string; isFallback: boolean; attemptTimeoutMs: number }> = [];

  // 4500ms total - 2500ms fallback reserve = 2000ms primary budget cap
  const res = await executeWithModelFallback({
    primaryModel: 'gemini-helium',
    keys: ['k0', 'k1', 'k2'],
    dbActiveIndex: 0,
    totalTimeoutMs: 4_500,
    primaryPerAttemptTimeoutMs: 20_000,
    fallbackReserveMs: 2_500,
    label: 'erp-sync',
    createClient: (apiKey) => ({ apiKey } as unknown as GoogleGenAI),
    run: async (_ai, _signal, meta) => {
      calls.push({
        model: meta.model,
        isFallback: meta.isFallback,
        attemptTimeoutMs: meta.attemptTimeoutMs,
      });
      if (!meta.isFallback) {
        const abortErr = new Error('timed out');
        abortErr.name = 'AbortError';
        throw abortErr;
      }
      return 'fallback-ok';
    },
  });

  assert.equal(res.result, 'fallback-ok');
  assert.equal(res.fallbackUsed, true);
  assert.equal(res.modelUsed, 'gemini-3.5-flash-lite');
  // Primary budget was capped to 4500 - 2500 = 2000ms
  assert.ok(calls.filter((c) => !c.isFallback).every((c) => c.attemptTimeoutMs <= 2_000));
  assert.ok(calls.some((c) => c.isFallback && c.attemptTimeoutMs >= 2_000));

  // When primaryModel is already gemini-3.5-flash-lite, no fallback transition runs
  const liteCalls: Array<{ isFallback: boolean; attemptTimeoutMs: number }> = [];
  const liteRes = await executeWithModelFallback({
    primaryModel: 'gemini-3.5-flash-lite',
    keys: ['k0', 'k1'],
    totalTimeoutMs: 45_000,
    sameModelPerAttemptTimeoutMs: 28_000,
    coolDownOnlyKeyErrors: true,
    createClient: (apiKey) => ({ apiKey } as unknown as GoogleGenAI),
    run: async (_ai, _signal, meta) => {
      liteCalls.push({ isFallback: meta.isFallback, attemptTimeoutMs: meta.attemptTimeoutMs });
      if (meta.attempt === 1) {
        const abortErr = new Error('timed out');
        abortErr.name = 'AbortError';
        throw abortErr;
      }
      return 'lite-ok';
    },
  });
  assert.equal(liteRes.result, 'lite-ok');
  assert.equal(liteRes.fallbackUsed, false);
  assert.equal(liteRes.modelUsed, 'gemini-3.5-flash-lite');
  assert.equal(liteCalls.length, 2);
  assert.equal(liteCalls[0].isFallback, false);
  assert.equal(liteCalls[0].attemptTimeoutMs, 28_000);
  // Timeout on coolDownOnlyKeyErrors must NOT penalize healthy key slot
  assert.equal(getOrderedKeySlotIndices(['k0', 'k1'], 0).cooledCount, 0);

  // 404 on primary model falls back; non-key 400 INVALID_ARGUMENT rethrows immediately
  const res404 = await executeWithModelFallback({
    primaryModel: 'gemini-4-hydrogen',
    keys: ['k0', 'k1'],
    totalTimeoutMs: 10_000,
    createClient: (apiKey) => ({ apiKey } as unknown as GoogleGenAI),
    run: async (_ai, _signal, meta) => {
      if (!meta.isFallback) {
        throw Object.assign(new Error('NOT_FOUND'), { status: 404 });
      }
      return 'recovered-404';
    },
  });
  assert.equal(res404.result, 'recovered-404');
  assert.equal(res404.fallbackUsed, true);

  let badReqAttempts = 0;
  await assert.rejects(
    executeWithModelFallback({
      primaryModel: 'gemini-4-hydrogen',
      keys: ['k0', 'k1'],
      totalTimeoutMs: 10_000,
      createClient: (apiKey) => ({ apiKey } as unknown as GoogleGenAI),
      run: async () => {
        badReqAttempts++;
        throw Object.assign(new Error('INVALID_ARGUMENT bad schema'), { status: 400 });
      },
    }),
    /INVALID_ARGUMENT/
  );
  assert.equal(badReqAttempts, 1);

  resetGeminiKeyStateForTests(0);
});
