import assert from 'node:assert/strict';
import test from 'node:test';
import {
  DEFAULT_APP_SETTINGS,
  sanitizeAppSettings,
} from './app-settings.ts';
import { validateWhatsappIngestPayload } from './whatsapp-batch.ts';
import {
  DEFAULT_WA_CONTACTS,
  formatSelfWhatsappSender,
  isSelfWhatsappSender,
  matchWhatsappContact,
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
    autoArchiveInfoOnly: false,
    includeSelfMessages: false,
    onlyAllowedContacts: true,
    whatsappContacts: [
      { id: 'me', matchName: '  sachet  ', displayName: 'Sachet', role: 'Me (PM)' },
      { id: 'dup', matchName: 'SACHET', displayName: 'Duplicate', role: 'Client' },
      { id: 'bad-role', matchName: 'Sushil', displayName: '', role: 'InvalidRole' },
      { id: 'empty', matchName: '   ', displayName: 'Ignored', role: 'Engineer' },
    ],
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
    autoArchiveInfoOnly: false,
    includeSelfMessages: false,
    onlyAllowedContacts: true,
    whatsappContacts: [
      { id: 'me', matchName: 'sachet', displayName: 'Sachet', role: 'Me (PM)' },
      { id: 'bad-role', matchName: 'Sushil', displayName: 'Sushil', role: 'Other' },
    ],
    model: 'gemini-helium',
  });
});

test('sanitizeAppSettings clamps numeric bounds and rejects disallowed model names', () => {
  const clamped = sanitizeAppSettings({
    batchIntervalMinutes: 1,
    chatRateLimitMax: 999,
    maxBatchSize: 200,
    model: 'gemini-4-neon', // paid model disallowed
    cooldownEnabled: 'not-a-bool',
  });

  assert.equal(clamped.batchIntervalMinutes, 5);
  assert.equal(clamped.chatRateLimitMax, 60);
  assert.equal(clamped.maxBatchSize, 50);
  assert.equal(clamped.model, 'gemini-3.5-flash-lite');
  assert.equal(clamped.cooldownEnabled, true);

  for (const freeModel of [
    'gemini-3.5-flash-lite',
    'gemini-flash-lite-latest',
    'gemini-flash-latest',
    'gemini-helium',
    'gemini-4-hydrogen',
  ] as const) {
    assert.equal(sanitizeAppSettings({ model: freeModel }).model, freeModel);
  }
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

test('matchWhatsappContact recognizes sachet as Me (PM) and assigns roles accurately', () => {
  const selfDirect = matchWhatsappContact(
    { sender: 'Sachet', messageText: 'Sent cement order.' },
    DEFAULT_WA_CONTACTS
  );
  assert.equal(selfDirect?.role, 'Me (PM)');
  assert.equal(selfDirect?.displayName, 'Sachet');

  const selfInGroupTitle = matchWhatsappContact(
    { sender: 'JCG-Internal – Milan (3 messages): Sachet', messageText: 'Approved.' },
    DEFAULT_WA_CONTACTS
  );
  assert.equal(selfInGroupTitle?.role, 'Me (PM)');
  assert.equal(selfInGroupTitle?.displayName, 'Sachet');

  const selfLeadingLine = matchWhatsappContact(
    { sender: 'JCG-Internal – Milan', messageText: 'Sachet: Ok send 40 bags OPC.' },
    DEFAULT_WA_CONTACTS
  );
  assert.equal(selfLeadingLine?.role, 'Me (PM)');

  const otherMentionsSelf = matchWhatsappContact(
    { sender: 'JCG-Internal – Site', messageText: 'Rojal: please confirm with Sachet.' },
    DEFAULT_WA_CONTACTS
  );
  assert.equal(otherMentionsSelf?.role, 'Engineer');
  assert.equal(otherMentionsSelf?.displayName, 'Rojal');

  const personalChat = matchWhatsappContact(
    { sender: 'Mom', messageText: 'Come home for dinner.' },
    DEFAULT_WA_CONTACTS
  );
  assert.equal(personalChat, null);
});

test('sanitizeWhatsappDailySummaryDraft validates date, non-empty content, and trims bounds', async () => {
  const { sanitizeWhatsappDailySummaryDraft } = await import('./app-settings.ts');
  assert.equal(sanitizeWhatsappDailySummaryDraft(null), null);
  assert.equal(sanitizeWhatsappDailySummaryDraft({ logDate: 'bad-date', generalBlock: 'Hi' }), null);
  assert.equal(sanitizeWhatsappDailySummaryDraft({ logDate: '2027-01-02', generalBlock: '  ', tomorrowBlock: '' }), null);

  const valid = sanitizeWhatsappDailySummaryDraft({
    logDate: '2027-01-02',
    daySummary: '  Pour completed at Kapan.  ',
    watchOuts: 'Check curing water tank.',
    nextDayPriorities: 'Inspect slab props.',
    generalBlock: 'Today Recap:\nPour completed at Kapan.',
    tomorrowBlock: 'Next-Day Priorities:\nInspect slab props.',
    generatedAt: '2027-01-02T03:00:00Z',
    modelUsed: 'gemini-3.5-flash-lite',
  });
  assert.ok(valid);
  assert.equal(valid.logDate, '2027-01-02');
  assert.equal(valid.daySummary, 'Pour completed at Kapan.');
  assert.equal(valid.modelUsed, 'gemini-3.5-flash-lite');
});

