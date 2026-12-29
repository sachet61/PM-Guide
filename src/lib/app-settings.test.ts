import assert from 'node:assert/strict';
import test from 'node:test';
import {
  DEFAULT_APP_SETTINGS,
  sanitizeAppSettings,
} from './app-settings.ts';
import { validateWhatsappIngestPayload } from './whatsapp-batch.ts';

test('sanitizeAppSettings returns defaults for invalid input and preserves valid overrides', () => {
  assert.deepEqual(sanitizeAppSettings(null), DEFAULT_APP_SETTINGS);
  assert.deepEqual(sanitizeAppSettings('bad'), DEFAULT_APP_SETTINGS);

  const custom = sanitizeAppSettings({
    cooldownEnabled: false,
    batchIntervalMinutes: 30,
    chatRateLimitEnabled: false,
    chatRateLimitMax: 25,
    ingestEnabled: false,
    filterNoiseEnabled: false,
    useFullContextEnabled: false,
    autoDailySummaryEnabled: false,
    maxBatchSize: 15,
    model: 'gemini-helium',
  });

  assert.deepEqual(custom, {
    cooldownEnabled: false,
    batchIntervalMinutes: 30,
    chatRateLimitEnabled: false,
    chatRateLimitMax: 25,
    ingestEnabled: false,
    filterNoiseEnabled: false,
    useFullContextEnabled: false,
    autoDailySummaryEnabled: false,
    maxBatchSize: 15,
    model: 'gemini-helium',
  });
});

test('sanitizeAppSettings clamps numeric bounds and rejects disallowed model names', () => {
  const clamped = sanitizeAppSettings({
    batchIntervalMinutes: 1,
    chatRateLimitMax: 999,
    maxBatchSize: 200,
    model: 'gemini-1.5-pro',
    cooldownEnabled: 'not-a-bool',
  });

  assert.equal(clamped.batchIntervalMinutes, 5);
  assert.equal(clamped.chatRateLimitMax, 60);
  assert.equal(clamped.maxBatchSize, 50);
  assert.equal(clamped.model, 'gemini-3.5-flash-lite');
  assert.equal(clamped.cooldownEnabled, true);
});

test('validateWhatsappIngestPayload respects filterNoise toggle', () => {
  const now = Date.parse('2026-12-29T10:00:00.000Z');
  const blocked = validateWhatsappIngestPayload(
    { sender: 'WhatsApp', text: '3 new messages' },
    now,
    { filterNoise: true }
  );
  assert.equal(blocked.ok, false);

  const allowed = validateWhatsappIngestPayload(
    { sender: 'WhatsApp', text: '3 new messages' },
    now,
    { filterNoise: false }
  );
  assert.equal(allowed.ok, true);
  if (allowed.ok) {
    assert.equal(allowed.data.messageText, '3 new messages');
  }
});
