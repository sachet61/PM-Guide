import assert from 'node:assert/strict';
import test from 'node:test';
import {
  addDaysISO,
  computeCuringStatus,
  countCompletedRoutine,
  countSiteChecks,
  diffDaysISO,
  formatWhatsAppReport,
  isSiteIncomplete,
} from './domain-utils';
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
