import assert from 'node:assert/strict';
import test from 'node:test';
import {
  AI_MAX_SNAPSHOT_BYTES,
  buildAiWorkspaceSnapshot,
} from './ai-actions.ts';
import {
  checkRateLimit,
  extractClientIp,
  handleAiChatRequest,
  normalizeAndValidateSnapshot,
  resetRateLimiterForTests,
} from './ai-server.ts';
import { INITIAL_SITES } from './jcg-standards.ts';
import type { WorkspaceData } from '../types/database';

function make15SiteWorkspace(): WorkspaceData {
  return {
    sites: INITIAL_SITES.map((s) => ({
      ...s,
      is_active: true,
      created_at: '',
    })),
    routineChecks: [],
    dailySummaries: [
      {
        id: 'sum',
        log_date: '2026-12-29',
        general_log: 'A'.repeat(1000),
        ceo_simon_sync_notes: 'B'.repeat(1000),
        tomorrow_priorities: 'C'.repeat(1000),
        updated_at: '',
      },
    ],
    siteLogs: [],
    blockers: [],
    holdPoints: [],
    curingTimers: [],
    milestones: [],
  };
}

test('15-site workspace snapshot stays compact well under size limit', () => {
  const snapshot = buildAiWorkspaceSnapshot(make15SiteWorkspace(), '2026-12-29');
  const bytes = Buffer.byteLength(JSON.stringify(snapshot), 'utf8');
  assert.ok(bytes < 10_000, `Expected compact snapshot < 10KB, got ${bytes}`);
  assert.ok(bytes < AI_MAX_SNAPSHOT_BYTES);
  assert.equal(snapshot.sites.length, 15);
  assert.equal(snapshot.dailySummary.generalLog.length, 500);
});

test('normalizeAndValidateSnapshot rejects oversized payloads with tooLarge flag', () => {
  const oversized = {
    logDate: '2026-12-29',
    dailySummary: {
      generalLog: 'X'.repeat(AI_MAX_SNAPSHOT_BYTES + 2000),
    },
  };
  const result = normalizeAndValidateSnapshot(oversized);
  assert.equal(result.tooLarge, true);
  assert.equal(result.snapshot, null);
});

test('checkRateLimit enforces sliding window and resets cleanly after window expires', () => {
  resetRateLimiterForTests();
  const base = 1_000_000;
  for (let i = 0; i < 3; i++) {
    const res = checkRateLimit('user:test', base + i * 100, 3, 10_000);
    assert.equal(res.allowed, true);
  }
  const blocked = checkRateLimit('user:test', base + 500, 3, 10_000);
  assert.equal(blocked.allowed, false);
  assert.ok(blocked.retryAfterSec >= 1);

  const afterWindow = checkRateLimit('user:test', base + 11_000, 3, 10_000);
  assert.equal(afterWindow.allowed, true);
  resetRateLimiterForTests();
});

test('extractClientIp prefers first x-forwarded-for hop', () => {
  assert.equal(
    extractClientIp({ 'x-forwarded-for': '203.0.113.7, 10.0.0.1' }, '127.0.0.1'),
    '203.0.113.7'
  );
  assert.equal(extractClientIp({}, '127.0.0.1'), '127.0.0.1');
});

test('handleAiChatRequest fails closed in production when unauthenticated', async () => {
  const prevNodeEnv = process.env.NODE_ENV;
  const prevKey = process.env.GEMINI_API_KEY;
  const prevToken = process.env.AI_ACCESS_TOKEN;
  process.env.NODE_ENV = 'production';
  process.env.GEMINI_API_KEY = 'dummy-test-key-value';
  process.env.AI_ACCESS_TOKEN = 'test-secret-token';
  try {
    const unauth = await handleAiChatRequest({
      headers: {},
      body: { message: 'hello', snapshot: { logDate: '2026-12-29' } },
      clientIp: '198.51.100.2',
    });
    assert.equal(unauth.status, 401);

    const badToken = await handleAiChatRequest({
      headers: { 'x-ai-access-token': 'wrong-token' },
      body: { message: 'hello', snapshot: { logDate: '2026-12-29' } },
      clientIp: '198.51.100.2',
    });
    assert.equal(badToken.status, 401);

    const badBearer = await handleAiChatRequest({
      headers: { authorization: 'Bearer' },
      body: { message: 'hello', snapshot: { logDate: '2026-12-29' } },
      clientIp: '198.51.100.2',
    });
    assert.equal(badBearer.status, 401);
  } finally {
    process.env.NODE_ENV = prevNodeEnv;
    process.env.GEMINI_API_KEY = prevKey;
    process.env.AI_ACCESS_TOKEN = prevToken;
    resetRateLimiterForTests();
  }
});

test('handleAiChatRequest returns 429 after rate limit is hit', async () => {
  resetRateLimiterForTests();
  const prevKey = process.env.GEMINI_API_KEY;
  const prevNodeEnv = process.env.NODE_ENV;
  process.env.NODE_ENV = 'development';
  process.env.GEMINI_API_KEY = 'dummy-test-key-value';
  try {
    for (let i = 0; i < 12; i++) {
      // Invalid body still consumes rate-limit bucket safely without calling Gemini
      await handleAiChatRequest({
        headers: {},
        body: {},
        clientIp: '203.0.113.99',
      });
    }
    const limited = await handleAiChatRequest({
      headers: {},
      body: {},
      clientIp: '203.0.113.99',
    });
    assert.equal(limited.status, 429);
    assert.ok(limited.headers?.['Retry-After']);
  } finally {
    process.env.NODE_ENV = prevNodeEnv;
    process.env.GEMINI_API_KEY = prevKey;
    resetRateLimiterForTests();
  }
});
