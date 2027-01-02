import assert from 'node:assert/strict';
import test from 'node:test';
import { buildTomorrowEngineerPlan } from './dispatch-planner.ts';
import type { ErpCompactDigest, ErpEngineerDispatch } from './jadan-erp.ts';

function makeDigest(overrides: Partial<ErpCompactDigest> = {}): ErpCompactDigest {
  return {
    snapshotDate: '2026-12-31',
    metrics: {
      activeProjects: 6,
      todayReportsCount: 5,
      missingReportsCount: 1,
      awaitingPmCount: 0,
      lowStockCount: 0,
      transfersWaiting: 0,
      pendingLeaveCount: 0,
      pendingVerificationsCount: 0,
      unreadNotificationsCount: 0,
    },
    activeProjects: [
      { id: 'p1', code: 'JCG-01', name: 'Kaushaltar', status: 'Active', engineer: 'Prabin R.', manager: 'PM', targetDate: '', location: 'Kaushaltar, Bhaktapur' },
      { id: 'p2', code: 'JCG-02', name: 'Thimi', status: 'Active', engineer: 'Prabin R.', manager: 'PM', targetDate: '', location: 'Thimi, Bhaktapur' },
      { id: 'p3', code: 'JCG-03', name: 'Kapan', status: 'Active', engineer: 'Prabin R.', manager: 'PM', targetDate: '', location: 'Kapan, Kathmandu' },
      { id: 'p4', code: 'JCG-04', name: 'Makalbari', status: 'Active', engineer: 'Prabin R.', manager: 'PM', targetDate: '', location: 'Makalbari, Kathmandu' },
      { id: 'p5', code: 'JCG-05', name: 'Nilopul', status: 'Active', engineer: 'Prabin R.', manager: 'PM', targetDate: '', location: 'Nilopul, Kathmandu' },
      { id: 'p6', code: 'JCG-06', name: 'Bhaisepati', status: 'Active', engineer: 'Basu', manager: 'PM', targetDate: '', location: 'Bhaisepati, Lalitpur' },
    ],
    lastSiteReports: [
      {
        project: 'Kapan',
        code: 'JCG-03',
        location: 'Kapan, Kathmandu',
        engineer: 'Prabin R.',
        lastReportDate: '2026-12-31',
        daysSinceLastReport: 0,
        status: 'Submitted',
        weather: 'Sunny',
        manpowerNote: '8 mistri',
        workItems: ['Column shuttering'],
        workPlanTomorrow: ['Slab dhalan casting from 9 AM'],
        receivedSummary: '',
        consumedSummary: '',
        requirementItems: ['50 bags OPC cement'],
        problems: '',
        decisions: '',
        reviewNote: '',
      },
      {
        project: 'Makalbari',
        code: 'JCG-04',
        location: 'Makalbari, Kathmandu',
        engineer: 'Prabin R.',
        lastReportDate: '2026-12-30',
        daysSinceLastReport: 1,
        isTodayMissing: true,
        status: 'Submitted',
        weather: '',
        manpowerNote: '',
        workItems: ['Brickwork'],
        workPlanTomorrow: ['Continue 1st floor brickwork'],
        receivedSummary: '',
        consumedSummary: '',
        requirementItems: [],
        problems: 'Missing revised electrical drawing',
        decisions: '',
        reviewNote: '',
      },
      {
        project: 'Bhaisepati',
        code: 'JCG-06',
        location: 'Bhaisepati, Lalitpur',
        engineer: 'Basu',
        lastReportDate: '2026-12-31',
        daysSinceLastReport: 0,
        status: 'Submitted',
        weather: '',
        manpowerNote: '',
        workItems: ['Plastering'],
        workPlanTomorrow: ['Pressure test bathroom plumbing'],
        receivedSummary: '',
        consumedSummary: '',
        requirementItems: [],
        problems: '',
        decisions: '',
        reviewNote: '',
      },
    ],
    missingTodayReports: [
      {
        code: 'JCG-04',
        project: 'Makalbari',
        engineer: 'Prabin R.',
        lastReportDate: '2026-12-30',
        daysSinceLastReport: 1,
      },
    ],
    stockAsOf: '2026-12-31',
    reports: [],
    awaitingPmRecords: [],
    lowStockMaterials: [],
    transfersWaiting: 0,
    notifications: [],
    sentBackWeeklyReports: [],
    pendingVerifications: [],
    pendingLeaves: [],
    attendanceToday: { today: '2026-12-31', totalRows: 0, presentCount: 0, absentCount: 0, pendingCount: 0, unconfirmedNames: [] },
    warnings: [],
    ...overrides,
  };
}

test('buildTomorrowEngineerPlan rolls year cleanly, covers all sites, excludes today manual pins, and prioritizes tomorrow concrete pour', () => {
  const todayDispatches: ErpEngineerDispatch[] = [
    {
      engineer: 'Prabin R.',
      locationClusters: ['Kaushaltar'],
      assignedSites: ['Kaushaltar'],
      missingReports: [],
      pinnedCount: 1,
      slots: [
        {
          id: 'today-pin',
          startTime: '10:00',
          endTime: '11:30',
          project: 'Kaushaltar',
          siteId: 'site-kaushaltar',
          location: 'Kaushaltar, Bhaktapur',
          visitReason: 'Client kitchen meeting',
          priorityTag: 'Pinned',
          sourceReportDate: '2026-12-31',
          daysSinceLastReport: 0,
          isUsingStaleReport: false,
          isTodayDsrMissing: false,
          sopCodes: ['SOP-DAILY'],
          dutyChecklist: [],
          considerations: [],
          isPinned: true,
          pinSource: 'Manual',
        },
      ],
      whatsappSchedule: 'Today draft',
    },
  ];

  const result = buildTomorrowEngineerPlan({
    snapshotDate: '2026-12-31',
    digest: makeDigest(),
    todayDispatches,
  });

  assert.equal(result.targetDate, '2027-01-01');
  assert.equal(result.engineerDispatches.length, 2);

  const prabin = result.engineerDispatches.find((d) => d.engineer === 'Prabin R.');
  assert.ok(prabin);
  assert.equal(prabin.pinnedCount, 0);
  assert.equal(prabin.slots.length, 5);
  assert.equal(prabin.slots[0].project, 'Kapan');
  assert.equal(prabin.slots[0].priorityTag, 'Concrete Pour');
  assert.equal(prabin.slots[0].startTime, '09:00');
  assert.equal(prabin.slots[0].endTime, '10:30');
  assert.ok(prabin.slots[0].dutyChecklist.some((d) => /Slab dhalan casting/i.test(d)));
  assert.ok(prabin.slots[0].dutyChecklist.some((d) => /50 bags OPC cement/i.test(d)));
  assert.match(prabin.whatsappSchedule, /Tomorrow's JCG Site Route \(2027-01-01\)/);
  assert.match(prabin.whatsappSchedule, /Pending DSR follow-up \(2026-12-31\): Makalbari/);

  const basu = result.engineerDispatches.find((d) => d.engineer === 'Basu');
  assert.ok(basu);
  assert.equal(basu.slots[0].priorityTag, 'Hold Point');
  assert.equal(basu.slots[0].startTime, '09:00');
  assert.equal(basu.slots[0].endTime, '10:30');

  // Directives stay 1-to-1 synced with dispatches
  assert.equal(result.engineerDirectives.length, result.engineerDispatches.length);
  const prabinDir = result.engineerDirectives.find((d) => d.engineer === 'Prabin R.');
  assert.ok(prabinDir);
  assert.equal(prabinDir.whatsappMessage, prabin.whatsappSchedule);
  assert.ok(prabinDir.missingReports.includes('Makalbari'));
});

test('buildTomorrowEngineerPlan keeps overflow sites visible at 16:30–17:00 instead of dropping any site', () => {
  const manyProjects = Array.from({ length: 10 }, (_, idx) => ({
    id: `mp-${idx + 1}`,
    code: `JCG-${idx + 1}`,
    name: `Site ${idx + 1}`,
    status: 'Active',
    engineer: 'Rojal',
    manager: 'PM',
    targetDate: '',
    location: `Area ${idx + 1}`,
  }));
  const digest = makeDigest({
    activeProjects: manyProjects,
    lastSiteReports: [],
    missingTodayReports: [],
  });
  const result = buildTomorrowEngineerPlan({
    snapshotDate: '2027-01-02',
    digest,
    todayDispatches: [],
  });
  assert.equal(result.targetDate, '2027-01-03');
  assert.equal(result.engineerDispatches[0].slots.length, 10);
  const overflow = result.engineerDispatches[0].slots.filter(
    (s) => s.startTime === '16:30' && s.endTime === '17:00'
  );
  assert.ok(overflow.length > 0, 'Expected overflow sites to remain visible at 16:30-17:00');
});
