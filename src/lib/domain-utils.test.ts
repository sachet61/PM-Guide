import assert from 'node:assert/strict';
import test from 'node:test';
import {
  addDaysISO,
  computeCuringStatus,
  computeSiteCheckProgress,
  countCompletedRoutine,
  countSiteChecks,
  diffDaysISO,
  formatWhatsAppReport,
  getSiteCheckLabel,
  getSiteCheckRoutineItems,
  isSiteCheckItemCompleted,
  isSiteIncomplete,
  isSiteRoutineKeyForItem,
  makeSiteRoutineKey,
} from './domain-utils';
import { SITE_TOGGLE_FIELDS, TOTAL_ROUTINE_ITEMS } from './jcg-standards';
import type { Site, SiteCuringTimer } from '../types/database';

test('date math helpers add and diff calendar days accurately', () => {
  assert.equal(addDaysISO('2026-12-01', 21), '2026-12-22');
  assert.equal(addDaysISO('2026-12-20', 15), '2027-01-04');
  assert.equal(diffDaysISO('2026-12-01', '2026-12-22'), 21);
  assert.equal(diffDaysISO('2026-12-22', '2026-12-20'), -2);
});

test('computeCuringStatus flags slab ready for formwork removal at 21 days', () => {
  const slabTimer: SiteCuringTimer = {
    id: 't1',
    site_id: 'site-loha-chowk',
    element_type: 'Slab',
    element_label: '1st Slab',
    cast_or_start_date: '2026-12-01',
    deshutter_days: 21,
    curing_days: 21,
    completed: false,
    created_at: '2026-12-01T00:00:00Z',
  };

  const day10 = computeCuringStatus(slabTimer, '2026-12-11');
  assert.equal(day10.pondingEndDate, '2026-12-04');
  assert.equal(day10.deshutterDue, false);
  assert.equal(day10.alertLabel, null);

  const day21 = computeCuringStatus(slabTimer, '2026-12-22');
  assert.equal(day21.deshutterDue, true);
  assert.equal(day21.curingDue, true);
  assert.equal(day21.progressPct, 100);
  assert.equal(day21.alertLabel, 'ready for formwork removal (21 days)');
});

test('computeCuringStatus handles Beam-Wall Joint 10 day wait alert', () => {
  const jointTimer: SiteCuringTimer = {
    id: 't2',
    site_id: 'site-kapan',
    element_type: 'Beam-Wall Joint',
    element_label: 'Ground Floor Masonry Joint',
    cast_or_start_date: '2026-12-10',
    deshutter_days: 0,
    curing_days: 10,
    completed: false,
    created_at: '2026-12-10T00:00:00Z',
  };
  const status = computeCuringStatus(jointTimer, '2026-12-20');
  assert.equal(status.deshutterDate, null);
  assert.equal(status.curingDue, true);
  assert.equal(status.alertLabel, 'ready for joint packing (10 days)');
});

test('countCompletedRoutine counts only completed valid routine items for target date', () => {
  const count = countCompletedRoutine(
    [
      {
        id: '1',
        log_date: '2026-12-28',
        block_name: 'Morning Launch',
        item_key: 'm1',
        completed: true,
        updated_at: '',
      },
      {
        id: '2',
        log_date: '2026-12-28',
        block_name: 'Morning Launch',
        item_key: 'm2',
        completed: false,
        updated_at: '',
      },
      {
        id: '3',
        log_date: '2026-12-27',
        block_name: 'Morning Launch',
        item_key: 'm3',
        completed: true,
        updated_at: '',
      },
      {
        id: '4',
        log_date: '2026-12-28',
        block_name: 'Other',
        item_key: 'invalid_key',
        completed: true,
        updated_at: '',
      },
    ],
    '2026-12-28'
  );
  assert.equal(count, 1);
});

test('formatWhatsAppReport includes date, routine score, logs, and site updates', () => {
  const sites: Site[] = [
    {
      id: 's1',
      name: 'Loha Chowk',
      engineer_name: 'Basu',
      is_active: true,
      created_at: '',
    },
  ];
  const log = {
    id: 'l1',
    log_date: '2026-12-28',
    site_id: 's1',
    focus_tag: 'Dhalan' as const,
    morning_ok: true,
    tech_drawing_ok: true,
    client_updated: true,
    erp_dsr_ok: true,
    bill_stock_ok: true,
    tomorrow_ordered: true,
    pm_log_note: 'Slab pour started at 8:45 AM with 75% tank stock.',
    audit_or_transfer_note: 'Shifted 1000L drum to Bhaisepati.',
    updated_at: '',
  };

  assert.equal(countSiteChecks(log), 6);
  assert.equal(isSiteIncomplete(log), false);

  const text = formatWhatsAppReport({
    logDate: '2026-12-28',
    routineChecks: [
      {
        id: 'r1',
        log_date: '2026-12-28',
        block_name: 'Morning Launch',
        item_key: 'm1',
        completed: true,
        updated_at: '',
      },
    ],
    summary: {
      id: 'sum1',
      log_date: '2026-12-28',
      general_log: 'Smooth field day.',
      ceo_simon_sync_notes: 'Approved cement brand.',
      tomorrow_priorities: 'Inspect Kapan HP-05.',
      updated_at: '',
    },
    sites,
    siteLogs: [log],
    openBlockerCount: 2,
  });

  assert.match(text, /JCG PM Daily Report/);
  assert.match(text, /1 \/ 16 Done/);
  assert.match(text, /Open Blockers: 2/);
  assert.match(text, /Smooth field day\./);
  assert.match(text, /Loha Chowk/);
  assert.match(text, /\[Dhalan\]/);
  assert.match(text, /6\/6 checks/);
  assert.match(text, /Shifted 1000L drum/);
});

test('makeSiteRoutineKey and isSiteRoutineKeyForItem isolate scoped keys cleanly', () => {
  const key = makeSiteRoutineKey('site-kapan', 'morning_ok', 'm1');
  assert.equal(key, 'site::site-kapan::morning_ok::m1');
  assert.equal(isSiteRoutineKeyForItem(key, 'm1'), true);
  assert.equal(isSiteRoutineKeyForItem(key, 'm2'), false);
  assert.equal(isSiteRoutineKeyForItem('m1', 'm1'), false);
});

test('getSiteCheckRoutineItems maps all 6 site checks to all 16 unique routine items', () => {
  const allKeys: string[] = [];
  for (const field of SITE_TOGGLE_FIELDS) {
    assert.ok(getSiteCheckLabel(field.key).length > 0);
    const mapped = getSiteCheckRoutineItems(field.key);
    assert.ok(mapped.length > 0, `expected items for ${field.key}`);
    for (const entry of mapped) {
      allKeys.push(entry.item.key);
    }
  }
  assert.equal(allKeys.length, TOTAL_ROUTINE_ITEMS);
  assert.equal(new Set(allKeys).size, TOTAL_ROUTINE_ITEMS);
});

test('isSiteCheckItemCompleted prefers site-scoped value and falls back to global Routine tab', () => {
  const checks = [
    {
      id: 'g1',
      log_date: '2026-12-28',
      block_name: 'Morning Launch',
      item_key: 'm1',
      completed: true,
      updated_at: '',
    },
    {
      id: 's1',
      log_date: '2026-12-28',
      block_name: 'Morning Launch',
      item_key: makeSiteRoutineKey('site-kapan', 'morning_ok', 'm1'),
      completed: false,
      updated_at: '',
    },
    {
      id: 's2',
      log_date: '2026-12-28',
      block_name: 'Morning Launch',
      item_key: makeSiteRoutineKey('site-kapan', 'morning_ok', 'm2'),
      completed: true,
      updated_at: '',
    },
  ];

  // Site-scoped false overrides global true
  assert.equal(
    isSiteCheckItemCompleted(checks, '2026-12-28', 'site-kapan', 'morning_ok', 'm1'),
    false
  );
  // Another site with no scoped row falls back to global true
  assert.equal(
    isSiteCheckItemCompleted(checks, '2026-12-28', 'site-thamel', 'morning_ok', 'm1'),
    true
  );
  // Unset item defaults to false
  assert.equal(
    isSiteCheckItemCompleted(checks, '2026-12-28', 'site-kapan', 'morning_ok', 'm3'),
    false
  );
  // Site-scoped rows never double-count the Routine tab score
  assert.equal(countCompletedRoutine(checks, '2026-12-28'), 1);
});

test('computeSiteCheckProgress tracks done, total, and allDone accurately', () => {
  const checks = ['m1', 'm2', 'm3'].map((k, idx) => ({
    id: `c${idx}`,
    log_date: '2026-12-28',
    block_name: 'Morning Launch',
    item_key: makeSiteRoutineKey('site-kapan', 'morning_ok', k),
    completed: true,
    updated_at: '',
  }));

  const partial = computeSiteCheckProgress(checks, '2026-12-28', 'site-kapan', 'morning_ok');
  assert.deepEqual(partial, { done: 3, total: 4, allDone: false });

  const complete = computeSiteCheckProgress(
    [
      ...checks,
      {
        id: 'c3',
        log_date: '2026-12-28',
        block_name: 'Morning Launch',
        item_key: makeSiteRoutineKey('site-kapan', 'morning_ok', 'm4'),
        completed: true,
        updated_at: '',
      },
    ],
    '2026-12-28',
    'site-kapan',
    'morning_ok'
  );
  assert.deepEqual(complete, { done: 4, total: 4, allDone: true });
});

test('formatWhatsAppReport omits empty legacy Site Updates and omits 0/6 checks label for note-only logs', () => {
  const sites: Site[] = [
    {
      id: 's1',
      name: 'Kapan',
      engineer_name: 'Prabin R.',
      is_active: true,
      created_at: '',
    },
  ];

  const noLogsReport = formatWhatsAppReport({
    logDate: '2027-01-02',
    routineChecks: [],
    summary: {
      id: 'sum1',
      log_date: '2027-01-02',
      general_log: 'Reviewed ERP briefings.',
      ceo_simon_sync_notes: '',
      tomorrow_priorities: '',
      updated_at: '',
    },
    sites,
    siteLogs: [],
    openBlockerCount: 0,
  });
  assert.doesNotMatch(noLogsReport, /\*Site Updates\*/);
  assert.doesNotMatch(noLogsReport, /No site logs recorded yet/);
  assert.match(noLogsReport, /Reviewed ERP briefings\./);

  const noteOnlyReport = formatWhatsAppReport({
    logDate: '2027-01-02',
    routineChecks: [],
    summary: undefined,
    sites,
    siteLogs: [
      {
        id: 'l-note',
        log_date: '2027-01-02',
        site_id: 's1',
        focus_tag: 'Normal',
        morning_ok: false,
        tech_drawing_ok: false,
        client_updated: false,
        erp_dsr_ok: false,
        bill_stock_ok: false,
        tomorrow_ordered: false,
        pm_log_note: 'Confirmed column curing water tank.',
        audit_or_transfer_note: '',
        updated_at: '',
      },
    ],
    openBlockerCount: 0,
  });
  assert.match(noteOnlyReport, /\*Site Updates\*/);
  assert.match(noteOnlyReport, /Kapan/);
  assert.match(noteOnlyReport, /Confirmed column curing water tank\./);
  assert.doesNotMatch(noteOnlyReport, /0\/6 checks/);
});


