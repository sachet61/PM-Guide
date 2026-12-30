import assert from 'node:assert/strict';
import test from 'node:test';
import {
  appendNoteLine,
  buildAiWorkspaceSnapshot,
  isDuplicateBlockerAction,
  isDuplicateCuringTimerAction,
  isNoteAlreadyInLogs,
  sanitizeAiActions,
} from './ai-actions';
import type { WorkspaceData } from '../types/database';

function makeWorkspace(): WorkspaceData {
  return {
    sites: [
      {
        id: 'site-kapan',
        name: 'Kapan',
        engineer_name: 'Prabin R.',
        is_active: true,
        created_at: '',
      },
      {
        id: 'site-thimi',
        name: 'Thimi',
        engineer_name: 'Rojal',
        is_active: true,
        created_at: '',
      },
    ],
    routineChecks: [
      {
        id: 'r1',
        log_date: '2026-12-29',
        block_name: 'Morning Launch',
        item_key: 'm1',
        completed: true,
        updated_at: '',
      },
      {
        id: 'r-old',
        log_date: '2026-12-28',
        block_name: 'Morning Launch',
        item_key: 'm2',
        completed: true,
        updated_at: '',
      },
    ],
    dailySummaries: [
      {
        id: 'sum-1',
        log_date: '2026-12-29',
        general_log: 'Visited Kapan in morning.',
        ceo_simon_sync_notes: '',
        tomorrow_priorities: '',
        updated_at: '',
      },
    ],
    siteLogs: [
      {
        id: 'l1',
        log_date: '2026-12-29',
        site_id: 'site-kapan',
        focus_tag: 'Dhalan',
        morning_ok: true,
        tech_drawing_ok: false,
        client_updated: false,
        erp_dsr_ok: false,
        bill_stock_ok: false,
        tomorrow_ordered: false,
        pm_log_note: '',
        audit_or_transfer_note: '',
        updated_at: '',
      },
    ],
    blockers: [
      {
        id: 'b-open',
        site_id: 'site-thimi',
        category: 'Drawing',
        title: 'Wait for revised staircase PDF',
        assigned_to: 'Rojal',
        due_date: '2026-12-30',
        status: 'Open',
        created_at: '',
        resolved_at: null,
      },
      {
        id: 'b-resolved',
        site_id: 'site-kapan',
        category: 'Material',
        title: 'Cement delivered',
        assigned_to: 'Prabin R.',
        due_date: null,
        status: 'Resolved',
        created_at: '',
        resolved_at: '2026-12-28',
      },
    ],
    holdPoints: [],
    curingTimers: [
      {
        id: 't-active',
        site_id: 'site-kapan',
        element_type: 'Slab',
        element_label: '1st Slab',
        cast_or_start_date: '2026-12-15',
        deshutter_days: 21,
        curing_days: 21,
        completed: false,
        created_at: '',
      },
      {
        id: 't-done',
        site_id: 'site-thimi',
        element_type: 'Column/Beam',
        element_label: 'Tie Beam',
        cast_or_start_date: '2026-12-01',
        deshutter_days: 1,
        curing_days: 10,
        completed: true,
        created_at: '',
      },
    ],
    milestones: [],
  };
}

test('appendNoteLine handles empty values, newlines, and exact duplicate lines', () => {
  assert.equal(appendNoteLine('', 'Inspect Kapan'), 'Inspect Kapan');
  assert.equal(
    appendNoteLine('Task 1', 'Task 2'),
    'Task 1\nTask 2'
  );
  assert.equal(
    appendNoteLine('Task 1\nTask 2', 'Task 2'),
    'Task 1\nTask 2'
  );
  assert.equal(appendNoteLine('Task 1', '   '), 'Task 1');
});

test('buildAiWorkspaceSnapshot scopes routine, site checks, open blockers, and active timers', () => {
  const snapshot = buildAiWorkspaceSnapshot(makeWorkspace(), '2026-12-29');
  assert.equal(snapshot.logDate, '2026-12-29');
  assert.equal(snapshot.routineItems.find((i) => i.key === 'm1')?.completed, true);
  assert.equal(snapshot.routineItems.find((i) => i.key === 'm2')?.completed, false);
  assert.equal(snapshot.sites.find((s) => s.id === 'site-kapan')?.focusTag, 'Dhalan');
  assert.equal(snapshot.openBlockers.length, 1);
  assert.equal(snapshot.openBlockers[0].id, 'b-open');
  assert.equal(snapshot.activeTimers.length, 1);
  assert.equal(snapshot.activeTimers[0].id, 't-active');
});

test('sanitizeAiActions accepts valid typed actions and drops invalid targets', () => {
  const snapshot = buildAiWorkspaceSnapshot(makeWorkspace(), '2026-12-29');
  const sanitized = sanitizeAiActions(
    [
      { type: 'toggle_routine', itemKey: 'm4', completed: true },
      { type: 'toggle_routine', itemKey: 'bad_key', completed: true },
      { type: 'toggle_site_check', siteName: 'Kapan', checkKey: 'erp_dsr_ok', completed: true },
      { type: 'toggle_site_check', siteId: 'site-nonexistent', checkKey: 'morning_ok' },
      { type: 'set_site_focus', siteId: 'site-thimi', focusTag: 'Blocked' },
      { type: 'set_site_focus', siteId: 'site-thimi', focusTag: 'InvalidTag' },
      {
        type: 'append_site_note',
        siteId: 'site-kapan',
        noteField: 'pm_log_note',
        text: 'Water tank at 80%.',
      },
      {
        type: 'update_daily_summary',
        summaryField: 'tomorrow_priorities',
        text: 'Inspect Kapan HP-05',
      },
      {
        type: 'create_blocker',
        siteId: 'site-thimi',
        category: 'Material',
        title: 'OPC cement delayed',
        dueDate: '2026-12-30',
      },
      {
        type: 'create_blocker',
        siteId: 'site-thimi',
        category: 'UnknownCat',
        title: 'Fallback category test',
        dueDate: 'not-a-date',
      },
      { type: 'resolve_blocker', blockerId: 'b-open' },
      { type: 'resolve_blocker', blockerId: 'b-resolved' },
      {
        type: 'create_curing_timer',
        siteId: 'site-kapan',
        elementType: 'Staircase',
        elementLabel: '1st Flight',
        castDate: '2026-12-29',
      },
    ],
    snapshot
  );

  assert.equal(sanitized.length, 9);
  assert.equal(sanitized[0].type, 'toggle_routine');
  assert.equal(sanitized[0].blockName, 'Morning Launch');
  assert.equal(sanitized[1].siteId, 'site-kapan');
  assert.equal(sanitized[2].focusTag, 'Blocked');
  assert.equal(sanitized[3].text, 'Water tank at 80%.');
  assert.equal(sanitized[4].summaryField, 'tomorrow_priorities');
  assert.equal(sanitized[5].dueDate, '2026-12-30');
  assert.equal(sanitized[6].category, 'General');
  assert.equal(sanitized[6].dueDate, null);
  assert.equal(sanitized[7].blockerId, 'b-open');
  assert.equal(sanitized[8].elementType, 'Staircase');
});

test('normalized note, blocker, and curing timer dedupe prevents duplicate entries', () => {
  assert.equal(
    appendNoteLine('Deliver 40 bags Shivam OPC cement to Kapan', 'deliver 40 bags shivam opc cement to kapan!'),
    'Deliver 40 bags Shivam OPC cement to Kapan'
  );
  assert.equal(
    appendNoteLine('Bhaisepati JCB arrival confirmed 8 AM', 'Bhaisepati JCB arrival confirmed 8 AM tomorrow'),
    'Bhaisepati JCB arrival confirmed 8 AM'
  );

  const ws = makeWorkspace();
  assert.equal(
    isDuplicateBlockerAction(
      { siteId: 'site-thimi', title: 'Wait for revised staircase PDF!' },
      ws.blockers
    ),
    true
  );
  assert.equal(
    isDuplicateBlockerAction(
      { siteId: 'site-kapan', title: 'Cement delivered' },
      ws.blockers
    ),
    false // resolved blockers may be re-opened
  );
  assert.equal(
    isDuplicateCuringTimerAction(
      {
        siteId: 'site-kapan',
        elementType: 'Slab',
        elementLabel: '1st Slab',
        castDate: '2026-12-15',
      },
      ws.curingTimers
    ),
    true
  );

  const snapWithWa = buildAiWorkspaceSnapshot(ws, '2026-12-29', 'Today Recap: Halchowk pour done.');
  assert.equal(snapWithWa.recentWhatsappContext, 'Today Recap: Halchowk pour done.');
});

test('curing timer dedupe enforces ±3 day proximity window and isNoteAlreadyInLogs checks yesterday logs', () => {
  const ws = makeWorkspace();

  // Existing active timer at Kapan: Slab '1st Slab' on 2026-12-15
  assert.equal(
    isDuplicateCuringTimerAction(
      {
        siteId: 'site-kapan',
        elementType: 'Slab',
        elementLabel: '1st Slab',
        castDate: '2026-12-17', // +2 days -> duplicate caught
      },
      ws.curingTimers
    ),
    true
  );

  assert.equal(
    isDuplicateCuringTimerAction(
      {
        siteId: 'site-kapan',
        elementType: 'Slab',
        elementLabel: '1st Slab',
        castDate: '2026-12-22', // +7 days -> outside ±3 days
      },
      ws.curingTimers
    ),
    false
  );

  assert.equal(
    isDuplicateCuringTimerAction(
      {
        siteId: 'site-kapan',
        elementType: 'Slab',
        elementLabel: '2nd Slab',
        castDate: '2026-12-16', // different slab
      },
      ws.curingTimers
    ),
    false
  );

  assert.equal(
    isNoteAlreadyInLogs(
      'site-kapan',
      'Makalbari flex banner arrived; provide support for slab rebar',
      [
        {
          site_id: 'site-kapan',
          pm_log_note: 'Makalbari flex banner arrived; provide support for slab rebar.',
          audit_or_transfer_note: '',
        },
      ]
    ),
    true
  );

  assert.equal(
    isNoteAlreadyInLogs(
      'site-kapan',
      'Completely new plumbing inspection scheduled',
      [
        {
          site_id: 'site-kapan',
          pm_log_note: 'Makalbari flex banner arrived; provide support for slab rebar.',
          audit_or_transfer_note: '',
        },
      ]
    ),
    false
  );
});
