import assert from 'node:assert/strict';
import test from 'node:test';
import {
  DEFAULT_APP_SETTINGS,
  sanitizeAppSettings,
} from './app-settings.ts';
import { validateWhatsappIngestPayload } from './whatsapp-batch.ts';
import {
  formatSelfWhatsappSender,
  isSelfWhatsappSender,
  stripSelfWhatsappPrefix,
} from './whatsapp-context.ts';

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
    includeSelfMessages: false,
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
    includeSelfMessages: false,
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

test('validateWhatsappIngestPayload tags second WhatsApp self/sent messages cleanly', () => {
  const now = Date.parse('2026-12-29T10:00:00.000Z');
  const sent = validateWhatsappIngestPayload(
    {
      direction: 'sent',
      sender: 'Kapan Site',
      text: 'Approved 40 bags Shivam OPC delivery for tomorrow.',
    },
    now
  );
  assert.equal(sent.ok, true);
  if (sent.ok) {
    assert.equal(sent.data.isSelf, true);
    assert.equal(sent.data.sender, 'YOU: Kapan Site');
    assert.equal(isSelfWhatsappSender(sent.data.sender), true);
    assert.equal(stripSelfWhatsappPrefix(sent.data.sender), 'Kapan Site');
  }

  // No double prefixing
  assert.equal(formatSelfWhatsappSender('YOU: Basu'), 'YOU: Basu');
  assert.equal(formatSelfWhatsappSender(''), 'YOU: My WhatsApp');
  assert.equal(isSelfWhatsappSender('Prabin R.'), false);

  const incoming = validateWhatsappIngestPayload(
    { sender: 'Prabin R.', text: 'Slab shuttering done.' },
    now
  );
  assert.equal(incoming.ok, true);
  if (incoming.ok) {
    assert.equal(incoming.data.isSelf, false);
  }
});
