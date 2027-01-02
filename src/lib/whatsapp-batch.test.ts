import assert from 'node:assert/strict';
import test from 'node:test';
import type { AiWorkspaceSnapshot } from './ai-actions.ts';
import { selectRelevantSkills } from './jcg-skills.ts';
import {
  computeWhatsappDedupeKey,
  evaluateBatchCooldown,
  extractNewWhatsappLines,
  formatDateInTimeZone,
  getGenerationConfigForModel,
  isRecentDuplicateWhatsappMessage,
  isWhatsappPlaceholderNoise,
  resolveBatchIntervalMinutes,
  resolveCostEfficientModel,
  sanitizeWhatsappBatchResults,
  sanitizeWhatsappDailyContext,
  selectNextBatchRows,
  shouldAutoArchiveProcessedItem,
  validateWhatsappIngestPayload,
  WA_DEFAULT_INTERVAL_MINUTES,
  WA_DEFAULT_MODEL,
  WA_MAX_FAST_CHUNK_HELIUM,
  WA_MAX_FAST_CHUNK_LITE,
  WA_MAX_GROUP_LEN,
  WA_MAX_INTERVAL_MINUTES,
  WA_MAX_MESSAGE_TEXT_LEN,
  WA_MAX_SENDER_LEN,
  WA_MIN_INTERVAL_MINUTES,
  WA_RETRY_SAFE_CHUNK,
} from './whatsapp-batch.ts';
import {
  extractManagedContextBlock,
  upsertManagedContextBlock,
} from './whatsapp-context.ts';

function makeSnapshot(): AiWorkspaceSnapshot {
  return {
    logDate: '2026-12-29',
    sites: [
      {
        id: 'site-kapan',
        name: 'Kapan',
        engineer: 'Prabin R.',
        focusTag: 'Normal',
        checks: {
          morning_ok: false,
          tech_drawing_ok: false,
          client_updated: false,
          erp_dsr_ok: false,
          bill_stock_ok: false,
          tomorrow_ordered: false,
        },
      },
      {
        id: 'site-thimi',
        name: 'Thimi',
        engineer: 'Rojal',
        focusTag: 'Dhalan',
        checks: {
          morning_ok: true,
          tech_drawing_ok: false,
          client_updated: false,
          erp_dsr_ok: false,
          bill_stock_ok: false,
          tomorrow_ordered: false,
        },
      },
    ],
    routineItems: [
      {
        key: 'm1',
        blockName: 'Morning Launch',
        time: '09:00',
        title: 'Check PPE',
        completed: false,
      },
    ],
    dailySummary: {
      generalLog: '',
      ceoSimonNotes: '',
      tomorrowPriorities: '',
    },
    openBlockers: [],
    activeTimers: [],
  };
}

test('resolveCostEfficientModel defaults to gemini-3.5-flash-lite and rejects deprecated models', () => {
  assert.equal(resolveCostEfficientModel(undefined), WA_DEFAULT_MODEL);
  assert.equal(resolveCostEfficientModel(''), 'gemini-3.5-flash-lite');
  assert.equal(resolveCostEfficientModel('gemini-helium'), 'gemini-helium');
  assert.equal(resolveCostEfficientModel('gemini-1.5-flash'), 'gemini-3.5-flash-lite');
  assert.equal(resolveCostEfficientModel('gemini-2.0-flash'), 'gemini-3.5-flash-lite');
  assert.equal(resolveCostEfficientModel('unknown-model'), 'gemini-3.5-flash-lite');
});

test('resolveBatchIntervalMinutes clamps between 5 and 120 with default 10', () => {
  assert.equal(resolveBatchIntervalMinutes(undefined), WA_DEFAULT_INTERVAL_MINUTES);
  assert.equal(resolveBatchIntervalMinutes('abc'), WA_DEFAULT_INTERVAL_MINUTES);
  assert.equal(resolveBatchIntervalMinutes('-5'), WA_DEFAULT_INTERVAL_MINUTES);
  assert.equal(resolveBatchIntervalMinutes('1'), WA_MIN_INTERVAL_MINUTES);
  assert.equal(resolveBatchIntervalMinutes('15'), 15);
  assert.equal(resolveBatchIntervalMinutes('240'), WA_MAX_INTERVAL_MINUTES);
});

test('evaluateBatchCooldown allows first/expired run and blocks during cooldown window', () => {
  const now = Date.parse('2026-12-29T10:00:00.000Z');
  assert.deepEqual(evaluateBatchCooldown(null, 10, now), {
    allowed: true,
    waitSeconds: 0,
    nextEligibleAt: null,
  });

  const expired = evaluateBatchCooldown('2026-12-29T09:49:00.000Z', 10, now);
  assert.equal(expired.allowed, true);
  assert.equal(expired.waitSeconds, 0);

  const active = evaluateBatchCooldown('2026-12-29T09:56:00.000Z', 10, now);
  assert.equal(active.allowed, false);
  assert.equal(active.waitSeconds, 360);
  assert.equal(active.nextEligibleAt, '2026-12-29T10:06:00.000Z');
});

test('selectNextBatchRows caps chunks per model and shrinks on retry to prevent 504 timeouts', () => {
  const rows = Array.from({ length: 20 }, (_, i) => ({
    id: `row-${i}`,
    sender: 'Prabin R.',
    group_name: 'Kapan',
    message_text: `Message ${i}`,
    received_at: '2026-12-29T10:00:00.000Z',
    attempts: 0,
  }));

  assert.equal(selectNextBatchRows([], 30, 'gemini-3.5-flash-lite').length, 0);
  assert.equal(
    selectNextBatchRows(rows, 30, 'gemini-3.5-flash-lite').length,
    WA_MAX_FAST_CHUNK_LITE
  );
  assert.equal(
    selectNextBatchRows(rows, 30, 'gemini-helium').length,
    WA_MAX_FAST_CHUNK_HELIUM
  );
  assert.equal(selectNextBatchRows(rows, 5, 'gemini-3.5-flash-lite').length, 5);

  const retrying = rows.map((r, i) => (i === 0 ? { ...r, attempts: 1 } : r));
  const retryChunk = selectNextBatchRows(retrying, 30, 'gemini-3.5-flash-lite');
  assert.equal(retryChunk.length, WA_RETRY_SAFE_CHUNK);
  assert.deepEqual(
    retryChunk.map((r) => r.id),
    ['row-0', 'row-1', 'row-2']
  );
});

test('computeWhatsappDedupeKey deduplicates normalized messages inside 2-min bucket only', () => {
  const base = Date.parse('2026-12-29T10:00:00.000Z');
  const k1 = computeWhatsappDedupeKey('Prabin R.', 'JCG Sites', 'Cement   shortage', base);
  const k2 = computeWhatsappDedupeKey('prabin r.', 'jcg sites', 'cement shortage', base + 30_000);
  const kNextBucket = computeWhatsappDedupeKey(
    'Prabin R.',
    'JCG Sites',
    'Cement shortage',
    base + 3 * 60_000
  );
  const kDiffText = computeWhatsappDedupeKey('Prabin R.', 'JCG Sites', 'Sand delivered', base);

  assert.equal(k1, k2);
  assert.notEqual(k1, kNextBucket);
  assert.notEqual(k1, kDiffText);
});

test('validateWhatsappIngestPayload rejects empty/collapsed Android summaries and clamps bounds', () => {
  const now = Date.parse('2026-12-29T10:00:00.000Z');

  assert.equal(validateWhatsappIngestPayload(null, now).ok, false);
  assert.equal(validateWhatsappIngestPayload({ sender: 'Prabin', text: '   ' }, now).ok, false);

  const collapsed = validateWhatsappIngestPayload(
    { sender: 'WhatsApp', text: '3 new messages' },
    now
  );
  assert.equal(collapsed.ok, false);
  if (!collapsed.ok) assert.equal(collapsed.ignored, true);

  const checking = validateWhatsappIngestPayload(
    { sender: 'WhatsApp', text: 'Checking for new messages...' },
    now
  );
  assert.equal(checking.ok, false);
  if (!checking.ok) assert.equal(checking.ignored, true);

  const unexpandedCurly = validateWhatsappIngestPayload(
    { sender: 'Milan', text: '{not_text}' },
    now
  );
  assert.equal(unexpandedCurly.ok, false);
  if (!unexpandedCurly.ok) assert.equal(unexpandedCurly.ignored, true);

  const unexpandedBracket = validateWhatsappIngestPayload(
    { sender: 'Milan', text: '[not_text_big]' },
    now
  );
  assert.equal(unexpandedBracket.ok, false);
  if (!unexpandedBracket.ok) assert.equal(unexpandedBracket.ignored, true);

  const prefersBigText = validateWhatsappIngestPayload(
    {
      sender: 'Prabin R.',
      groupName: '[not_sub_text]',
      text: 'Short preview',
      bigText: 'Full expanded WhatsApp message: Deliver 40 bags Shivam OPC to Kapan before 10 AM.',
    },
    now
  );
  assert.equal(prefersBigText.ok, true);
  if (prefersBigText.ok) {
    assert.equal(prefersBigText.data.groupName, '');
    assert.equal(
      prefersBigText.data.messageText,
      'Full expanded WhatsApp message: Deliver 40 bags Shivam OPC to Kapan before 10 AM.'
    );
  }

  const prefersExpandedLines = validateWhatsappIngestPayload(
    {
      sender: 'JCG-Internal – Milan (3 messages)',
      text: '3 new messages',
      bigText: '[not_text_big]',
      textLines: 'Rojal: 25 bags cement arrived\nSachet: Good, check water tank too',
    },
    now
  );
  assert.equal(prefersExpandedLines.ok, true);
  if (prefersExpandedLines.ok) {
    assert.equal(
      prefersExpandedLines.data.messageText,
      'Rojal: 25 bags cement arrived\nSachet: Good, check water tank too'
    );
  }

  const rawNewlinesAndQuotes = validateWhatsappIngestPayload(
    `{
  "sender": "JCG-Internal – Milan",
  "groupName": "",
  "text": "2 new messages",
  "bigText": "",
  "textLines": "Rojal: Delivered "40" bags cement\nSachet: Checked on site"
}`,
    now
  );
  assert.equal(rawNewlinesAndQuotes.ok, true);
  if (rawNewlinesAndQuotes.ok) {
    assert.match(rawNewlinesAndQuotes.data.messageText, /40/);
    assert.match(rawNewlinesAndQuotes.data.messageText, /Checked on site/);
  }

  const formEncoded = validateWhatsappIngestPayload(
    'sender=Prabin+R.&text=Short&textLines=Line+1%0ALine+2+cement+ready',
    now
  );
  assert.equal(formEncoded.ok, true);
  if (formEncoded.ok) {
    assert.equal(formEncoded.data.sender, 'Prabin R.');
    assert.equal(formEncoded.data.messageText, 'Line 1\nLine 2 cement ready');
  }

  const valid = validateWhatsappIngestPayload(
    {
      sender: 'A'.repeat(250),
      groupName: 'B'.repeat(250),
      text: 'C'.repeat(1500),
    },
    now
  );
  assert.equal(valid.ok, true);
  if (valid.ok) {
    assert.equal(valid.data.sender.length, WA_MAX_SENDER_LEN);
    assert.equal(valid.data.groupName.length, WA_MAX_GROUP_LEN);
    assert.equal(valid.data.messageText.length, WA_MAX_MESSAGE_TEXT_LEN);
    assert.equal(valid.data.dedupeKey.length, 40);
  }
});

test('sanitizeWhatsappBatchResults filters unknown/duplicate IDs and sanitizes nested actions', () => {
  const snapshot = makeSnapshot();
  const pendingRows = [
    {
      id: 'row-1',
      sender: 'Prabin R.',
      group_name: 'Kapan',
      message_text: 'Need 30 bags OPC cement urgently',
      received_at: '2026-12-29T09:50:00.000Z',
      attempts: 0,
    },
  ];

  const results = sanitizeWhatsappBatchResults(
    {
      items: [
        {
          id: 'row-1',
          siteName: 'kapan',
          priority: 'High',
          summary: 'Need 30 bags OPC cement at Kapan.',
          watchOut: 'Slab casting could pause without Shivam OPC.',
          draftReply: 'Noted, dispatching cement today.',
          actions: [
            {
              type: 'create_blocker',
              siteName: 'Kapan',
              category: 'Material',
              title: 'Deliver 30 bags OPC cement',
              assignedTo: 'Prabin R.',
              dueDate: '2026-12-29',
            },
            {
              type: 'delete_all_sites',
              siteName: 'Kapan',
            },
          ],
        },
        // Duplicate row-1 should be dropped
        {
          id: 'row-1',
          siteName: 'Thimi',
          priority: 'Low',
          summary: 'Duplicate entry.',
          actions: [],
        },
        // Unknown ID should be dropped
        {
          id: 'row-evil',
          siteName: 'Thimi',
          priority: 'Urgent',
          summary: 'Should not appear.',
          actions: [],
        },
      ],
    },
    pendingRows,
    snapshot
  );

  assert.equal(results.length, 1);
  assert.equal(results[0].id, 'row-1');
  assert.equal(results[0].siteId, 'site-kapan');
  assert.equal(results[0].siteName, 'Kapan');
  assert.equal(results[0].priority, 'High');
  assert.equal(results[0].actions.length, 1);
  assert.equal(results[0].actions[0].type, 'create_blocker');

  const invalidPriority = sanitizeWhatsappBatchResults(
    {
      items: [
        {
          id: 'row-1',
          siteName: '',
          priority: 'CRITICAL_OVERRIDE',
          summary: '',
          actions: [],
        },
      ],
    },
    pendingRows,
    snapshot
  );
  assert.equal(invalidPriority[0].priority, 'Normal');
  assert.equal(invalidPriority[0].summary, 'Update reviewed from WhatsApp notification.');
});

test('sanitizeWhatsappDailyContext validates fields and ignores empty payloads', () => {
  assert.equal(sanitizeWhatsappDailyContext(null), null);
  assert.equal(
    sanitizeWhatsappDailyContext({
      dailyContext: { daySummary: '  ', watchOuts: '', nextDayPriorities: '' },
    }),
    null
  );

  const parsed = sanitizeWhatsappDailyContext({
    dailyContext: {
      daySummary: '  - Kapan slab prep checked\n- Thimi cement delayed  ',
      watchOuts: '  Verify Shivam OPC delivery tomorrow AM.  ',
      nextDayPriorities: '  1. Confirm Kapan pour crew  ',
    },
  });
  assert.deepEqual(parsed, {
    daySummary: '- Kapan slab prep checked\n- Thimi cement delayed',
    watchOuts: 'Verify Shivam OPC delivery tomorrow AM.',
    nextDayPriorities: '1. Confirm Kapan pour crew',
  });
});

test('managed context block upsert/extract preserves manual PM notes without duplicating', () => {
  const first = upsertManagedContextBlock(
    'My manual site note: met client at Kapan.',
    'Today Recap:\n- Cement confirmed'
  );
  assert.match(first, /My manual site note: met client at Kapan\./);
  assert.equal(
    extractManagedContextBlock(first),
    'Today Recap:\n- Cement confirmed'
  );

  const updated = upsertManagedContextBlock(
    first,
    'Today Recap:\n- Cement confirmed\n- Steel delivered at Thimi'
  );
  assert.match(updated, /My manual site note: met client at Kapan\./);
  assert.equal(
    extractManagedContextBlock(updated),
    'Today Recap:\n- Cement confirmed\n- Steel delivered at Thimi'
  );
  assert.equal(updated.split('--- WhatsApp Daily Context ---').length - 1, 1);
});

test('isRecentDuplicateWhatsappMessage catches cross-bucket & stacked banners without dropping new lines', () => {
  const now = Date.parse('2026-12-29T10:05:00.000Z');
  const recent = [
    {
      sender: 'JCG-Internal – Milan',
      group_name: 'Khumaltar Site',
      message_text: 'Tile return approx 30 boxes ready',
      received_at: '2026-12-29T10:01:58.000Z',
    },
  ];

  // Crossed 2-minute bucket boundary -> still caught within 15 min window
  assert.equal(
    isRecentDuplicateWhatsappMessage(
      {
        sender: 'JCG-Internal – Milan (2 messages)',
        groupName: 'Khumaltar Site',
        messageText: 'Milan: Tile return approx 30 boxes ready',
      },
      recent,
      15 * 60_000,
      now
    ),
    true
  );

  // Stacked banner WITH a genuinely new second line -> NOT duplicate
  assert.equal(
    isRecentDuplicateWhatsappMessage(
      {
        sender: 'JCG-Internal – Milan (2 messages)',
        groupName: 'Khumaltar Site',
        messageText: 'Milan: Tile return approx 30 boxes ready\nMilan: Driver reached gate',
      },
      recent,
      15 * 60_000,
      now
    ),
    false
  );
});

test('shouldAutoArchiveProcessedItem archives only non-urgent 0-action items and selectRelevantSkills matches domain keywords', () => {
  assert.equal(
    shouldAutoArchiveProcessedItem({
      id: '1',
      siteId: 'site-kapan',
      siteName: 'Kapan',
      priority: 'Normal',
      summary: 'Noted thanks.',
      watchOut: '',
      draftReply: '',
      actions: [],
    }),
    true
  );
  assert.equal(
    shouldAutoArchiveProcessedItem({
      id: '2',
      siteId: 'site-kapan',
      siteName: 'Kapan',
      priority: 'High',
      summary: 'Urgent pour pause.',
      watchOut: '',
      draftReply: '',
      actions: [],
    }),
    false
  );

  const skills = selectRelevantSkills('Bhainsepati slab dhalan curing & Shivam OPC bill', 3);
  assert.equal(skills.skillIds.includes('site_aliases'), true);
  assert.equal(skills.skillIds.includes('concrete_curing'), true);
  assert.equal(skills.skillIds.includes('erp_billing_stock'), true);
});

test('all 5 free Gemini models resolve safely with model-appropriate thinking_level and chunk limits', () => {
  const rows = Array.from({ length: 12 }, (_, i) => ({
    id: `r-${i}`,
    sender: 'Basu',
    group_name: 'Bhaisepati',
    message_text: `Update ${i}`,
    received_at: '2026-12-29T10:00:00.000Z',
    attempts: 0,
  }));

  assert.equal(resolveCostEfficientModel('gemini-4-hydrogen'), 'gemini-4-hydrogen');
  assert.equal(resolveCostEfficientModel('gemini-flash-latest'), 'gemini-flash-latest');
  assert.equal(resolveCostEfficientModel('gemini-flash-lite-latest'), 'gemini-flash-lite-latest');
  assert.equal(resolveCostEfficientModel('gemini-4-neon'), 'gemini-3.5-flash-lite');

  assert.deepEqual(getGenerationConfigForModel('gemini-3.5-flash-lite'), {
    thinking_level: 'minimal',
  });
  assert.deepEqual(getGenerationConfigForModel('gemini-helium'), {
    thinking_level: 'minimal',
  });
  assert.deepEqual(getGenerationConfigForModel('gemini-4-hydrogen'), {
    thinking_level: 'low',
  });
  assert.equal(getGenerationConfigForModel('gemini-flash-latest'), undefined);
  assert.equal(getGenerationConfigForModel('gemini-flash-lite-latest'), undefined);

  assert.equal(selectNextBatchRows(rows, 30, 'gemini-flash-lite-latest').length, WA_MAX_FAST_CHUNK_LITE);
  assert.equal(selectNextBatchRows(rows, 30, 'gemini-flash-latest').length, WA_MAX_FAST_CHUNK_HELIUM);
  assert.equal(selectNextBatchRows(rows, 30, 'gemini-4-hydrogen').length, WA_MAX_FAST_CHUNK_HELIUM);
});

test('extractNewWhatsappLines strips stacked seen lines + WhatsApp media noise and anchors Nepal date', () => {
  const now = Date.parse('2026-12-30T01:00:00.000Z');
  const recent = [
    {
      sender: 'Prabin R.',
      group_name: 'Makalbari',
      message_text: [
        '@Prabin Raut Jadan makalbariko flex aako cha lera gayera haal hai voli dekhiney thauma',
        'Brick ko lagi slab bata rebar nikaleko xa sir yesmai support dinu parxa',
        'Nilopulko groupma , sabai pillar jute sacks ley chopera , bora ni bijeko pillar ni bijeko pathau hai groupma .',
        'Likewise in kapan group, very deep curing for columns and foundations',
      ].join('\n'),
      received_at: '2026-12-29T13:00:00.000Z',
    },
  ];

  const stackedWithNoise = [
    '@Prabin Raut Jadan makalbariko flex aako cha lera gayera haal hai voli dekhiney thauma',
    '📷 Sent a photo',
    'Sample',
    'Brick ko lagi slab bata rebar nikaleko xa sir yesmai support dinu parxa',
    'Nilopulko groupma , sabai pillar jute sacks ley chopera , bora ni bijeko pillar ni bijeko pathau hai groupma .',
    'Likewise in kapan group, very deep curing for columns and foundations',
    'Okay sir',
  ].join('\n');

  const res = extractNewWhatsappLines(
    stackedWithNoise,
    recent,
    'Prabin R.',
    'Makalbari',
    36 * 60 * 60_000,
    now
  );
  assert.equal(res.keptText, 'Okay sir');
  assert.equal(res.strippedCount, 6);

  const onlyNoiseAndOld = extractNewWhatsappLines(
    '📷 Sent a photo\nSample\nBrick ko lagi slab bata rebar nikaleko xa sir yesmai support dinu parxa',
    recent,
    'Prabin R.',
    'Makalbari',
    36 * 60 * 60_000,
    now
  );
  assert.equal(onlyNoiseAndOld.keptText, '');

  assert.equal(isWhatsappPlaceholderNoise('📷 Sent a photo'), true);
  assert.equal(isWhatsappPlaceholderNoise('Sample'), true);
  assert.equal(isWhatsappPlaceholderNoise('Slab dhalan ready at 8 AM'), false);

  // UTC 20:15 on Dec 29 = 02:00 AM on Dec 30 in Nepal Time (UTC+5:45)
  assert.equal(formatDateInTimeZone('2026-12-29T20:15:00.000Z', 'Asia/Kathmandu'), '2026-12-30');
  assert.equal(formatDateInTimeZone('2026-12-29T12:00:00.000Z', 'Asia/Kathmandu'), '2026-12-29');
});
