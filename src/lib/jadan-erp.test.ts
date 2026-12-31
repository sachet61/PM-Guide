import assert from 'node:assert/strict';
import test from 'node:test';
import {
  DEFAULT_ERP_URL,
  buildCompactErpDigest,
  extractCookieHeaderFromResponse,
  fetchJadanErpRawPayloads,
  getErpConfigFromEnv,
  getXsrfTokenFromCookieJar,
} from './jadan-erp.ts';
import { buildFallbackErpInsights } from './erp-server.ts';

test('extractCookieHeaderFromResponse handles multiple Set-Cookie headers and Expires commas safely', () => {
  const headers = new Headers();
  headers.append(
    'set-cookie',
    'XSRF-TOKEN=abc123; Expires=Wed, 30 Dec 2026 20:00:00 GMT; Path=/; Secure; SameSite=Lax'
  );
  headers.append(
    'set-cookie',
    'jadan_session=xyz789; Expires=Thu, 31 Dec 2026 20:00:00 GMT; HttpOnly; Path=/'
  );

  const cookie = extractCookieHeaderFromResponse(headers);
  assert.equal(cookie, 'XSRF-TOKEN=abc123; jadan_session=xyz789');

  // Fallback check when only combined set-cookie header exists
  const combined = {
    get: (name: string) =>
      name.toLowerCase() === 'set-cookie'
        ? 'XSRF-TOKEN=t1; Expires=Wed, 30 Dec 2026 20:00:00 GMT; Path=/, laravel_session=s2; HttpOnly; Path=/'
        : null,
  } as unknown as Headers;
  assert.equal(
    extractCookieHeaderFromResponse(combined),
    'XSRF-TOKEN=t1; laravel_session=s2'
  );
});

test('getErpConfigFromEnv defaults ERP_URL and rejects non-HTTP protocols', () => {
  const prevUrl = process.env.ERP_URL;
  const prevUser = process.env.ERP_USER;
  const prevPass = process.env.ERP_PASS;
  try {
    delete process.env.ERP_URL;
    process.env.ERP_USER = 'pm@jcg.example';
    process.env.ERP_PASS = 'secret';

    const cfg = getErpConfigFromEnv();
    assert.ok(cfg);
    assert.equal(cfg.baseUrl, DEFAULT_ERP_URL);

    process.env.ERP_URL = 'file:///etc/passwd';
    assert.equal(getErpConfigFromEnv(), null);

    process.env.ERP_URL = DEFAULT_ERP_URL;
    delete process.env.ERP_PASS;
    assert.equal(getErpConfigFromEnv(), null);
  } finally {
    if (prevUrl === undefined) delete process.env.ERP_URL;
    else process.env.ERP_URL = prevUrl;
    if (prevUser === undefined) delete process.env.ERP_USER;
    else process.env.ERP_USER = prevUser;
    if (prevPass === undefined) delete process.env.ERP_PASS;
    else process.env.ERP_PASS = prevPass;
  }
});

test('buildCompactErpDigest filters reports, excludes deleted records, flags low stock, and caps lists', () => {
  const now = new Date('2026-12-30T08:00:00.000Z');
  const rawRecords = [
    {
      id: 'del-1',
      reference: 'REQ-DEL',
      deleted: true,
      awaitingPm: true,
      status: 'Pending',
      projectId: 'p1',
      date: '2026-12-30',
    },
    ...Array.from({ length: 35 }, (_, idx) => ({
      id: `rec-${idx}`,
      reference: `REQ-${idx}`,
      deleted: false,
      awaitingPm: idx < 20,
      status: idx < 20 ? 'Awaiting PM' : 'Pending',
      approvalReason: 'Urgent slab rebar order',
      requestedBy: 'Prabin R.',
      projectId: 'p1',
      date: '2026-12-30',
      submittedAt: `2026-12-30T0${idx % 9}:00:00Z`,
      lines: [{ name: 'TMT 12mm', qty: 5, unit: 'tons' }],
    })),
    {
      id: 'done-1',
      reference: 'REQ-DONE',
      deleted: false,
      awaitingPm: false,
      status: 'Approved',
      projectId: 'p1',
      date: '2026-12-30',
    },
  ];

  const digest = buildCompactErpDigest(
    {
      state: {
        workspace: {
          projects: [
            {
              id: 'p1',
              code: 'JCG-01',
              name: 'Kaushaltar Residence',
              location: 'Bhaktapur',
              engineer: 'Prabin R.',
              manager: 'PM',
              status: 'Active',
              targetDate: '2027-06-01',
            },
            {
              id: 'p2',
              code: 'JCG-02',
              name: 'Old Handover Site',
              status: 'Completed',
            },
          ],
        },
        reports: [
          {
            id: 'r-old-clean',
            date: '2026-12-01',
            projectId: 'p1',
            weather: 'Clear',
            problems: '',
            decisions: '',
            requirementRows: [],
          },
          {
            id: 'r-old-problem',
            date: '2026-12-10',
            projectId: 'p1',
            problems: 'Water seepage at basement wall',
            requirementRows: [],
          },
          {
            id: 'r-today',
            date: '2026-12-30',
            projectId: 'p1',
            weather: 'Sunny',
            problems: '',
            requirementRows: [{ item: 'OPC Cement' }],
          },
        ],
        records: rawRecords,
      },
      stockAll: {
        asOf: '2026-12-30T07:55:00Z',
        transfersWaiting: [{ id: 't1' }, { id: 't2' }],
        materials: [
          {
            key: 'cement-opc',
            name: 'OPC Cement',
            unit: 'bags',
            category: 'Cement',
            total: 40,
            minimum: 50,
            siteCount: 2,
            sites: { p1: 10, p2: 30 },
          },
          {
            key: 'sand',
            name: 'River Sand',
            unit: 'tippers',
            category: 'Aggregate',
            total: 20,
            minimum: 5,
            siteCount: 1,
            sites: { p1: 20 },
          },
        ],
      },
      notifications: [
        {
          id: 'n1',
          type: 'approval',
          title: 'Urgent PO needs sign-off',
          body: 'Please approve REQ-0',
          projectId: 'p1',
          priority: 'high',
          readAt: null,
          acknowledgedAt: null,
          createdAt: '2026-12-30T07:50:00Z',
        },
        {
          id: 'n2',
          type: 'info',
          title: 'Already read update',
          priority: 'low',
          readAt: '2026-12-30T07:00:00Z',
          acknowledgedAt: '2026-12-30T07:00:00Z',
          createdAt: '2026-12-30T06:00:00Z',
        },
      ],
      weeklyReports: [
        {
          id: 'w1',
          projectId: 'p1',
          engineer: 'Prabin R.',
          start: '2026-12-21',
          end: '2026-12-27',
          status: 'Sent Back',
          sentBack: true,
        },
        {
          id: 'w2',
          projectId: 'p1',
          status: 'Approved',
          sentBack: false,
        },
      ],
      verification: [
        {
          id: 'v1',
          summary: 'Verify steel bill #44',
          date: '2026-12-29',
          projectId: 'p1',
          status: 'Pending',
          createdByName: 'Rojal',
        },
        {
          id: 'v2',
          summary: 'Done check',
          status: 'Verified',
        },
      ],
      leave: {
        rows: [
          {
            id: 'l1',
            name: 'Basu',
            status: 'Pending',
            from: '2027-01-02',
            to: '2027-01-03',
            days: 2,
            reason: 'Family function',
          },
          {
            id: 'l2',
            name: 'Milan',
            status: 'Approved',
            from: '2026-12-20',
            to: '2026-12-20',
            days: 1,
          },
        ],
      },
      managerAttendance: {
        today: '2026-12-30',
        rows: [
          { id: 'a1', date: '2026-12-30', status: 'Present', name: 'Prabin R.', confirmedBy: 'PM' },
          { id: 'a2', date: '2026-12-30', status: 'Pending', name: 'Rojal', confirmedBy: '' },
        ],
      },
    },
    { now, timeZone: 'Asia/Kathmandu' }
  );

  assert.equal(digest.metrics.activeProjects, 1);
  assert.equal(digest.metrics.todayReportsCount, 1);
  assert.equal(digest.reports.length, 2); // old-clean dropped; old-problem + today kept
  assert.equal(digest.metrics.awaitingPmCount, 35); // deleted & approved excluded
  assert.equal(digest.awaitingPmRecords.length, 30); // capped at 30
  assert.equal(digest.metrics.lowStockCount, 1);
  assert.equal(digest.lowStockMaterials[0].name, 'OPC Cement');
  assert.equal(digest.metrics.transfersWaiting, 2);
  assert.equal(digest.metrics.unreadNotificationsCount, 1);
  assert.equal(digest.sentBackWeeklyReports.length, 1);
  assert.equal(digest.metrics.pendingVerificationsCount, 1);
  assert.equal(digest.metrics.pendingLeaveCount, 1);
  assert.equal(digest.attendanceToday.presentCount, 1);
  assert.equal(digest.attendanceToday.pendingCount, 1);

  const fallback = buildFallbackErpInsights(digest, '503 overload');
  assert.match(fallback.summary_markdown, /Executive Daily Summary/);
  assert.match(fallback.summary_markdown, /Kaushaltar Residence|awaiting PM approval/);
  assert.ok(fallback.action_items.length > 0);
  assert.equal(fallback.action_items[0].priority, 'High');
});

test('fetchJadanErpRawPayloads runs Sanctum CSRF cookie handshake, sends decoded X-XSRF-TOKEN, and merges regenerated login cookies', async () => {
  const jar = new Map<string, string>([['XSRF-TOKEN', 'abc%3D123%2F']]);
  assert.equal(getXsrfTokenFromCookieJar(jar), 'abc=123/');

  const origFetch = globalThis.fetch;
  const seenCalls: Array<{ url: string; method: string; headers: Headers }> = [];

  globalThis.fetch = (async (input: string | URL | Request, init?: RequestInit) => {
    const url = String(input);
    const method = init?.method || 'GET';
    const headers = new Headers(init?.headers);
    seenCalls.push({ url, method, headers });

    if (url.endsWith('/sanctum/csrf-cookie')) {
      const respHeaders = new Headers();
      respHeaders.append('set-cookie', 'XSRF-TOKEN=tok%3D1; Path=/; SameSite=Lax');
      respHeaders.append('set-cookie', 'jadan_session=pre-login; HttpOnly; Path=/');
      return new Response(null, { status: 204, headers: respHeaders });
    }
    if (url.endsWith('/api/auth/login')) {
      assert.equal(headers.get('x-xsrf-token'), 'tok=1');
      assert.equal(headers.get('x-requested-with'), 'XMLHttpRequest');
      assert.match(headers.get('cookie') || '', /jadan_session=pre-login/);
      const respHeaders = new Headers();
      respHeaders.append('set-cookie', 'jadan_session=post-login; HttpOnly; Path=/');
      return new Response(JSON.stringify({ ok: true }), { status: 200, headers: respHeaders });
    }
    assert.match(headers.get('cookie') || '', /jadan_session=post-login/);
    if (url.endsWith('/api/state')) {
      return new Response(JSON.stringify({ workspace: { projects: [] }, reports: [], records: [] }), {
        status: 200,
      });
    }
    return new Response(JSON.stringify(url.endsWith('/leave') || url.endsWith('/manager-attendance') ? { rows: [] } : []), {
      status: 200,
    });
  }) as typeof fetch;

  try {
    const result = await fetchJadanErpRawPayloads({
      baseUrl: DEFAULT_ERP_URL,
      email: 'pm@jcg.example',
      password: 'secret',
    });
    assert.ok(result.state);
    assert.equal(seenCalls[0]?.url, `${DEFAULT_ERP_URL}/sanctum/csrf-cookie`);
    assert.equal(seenCalls[1]?.url, `${DEFAULT_ERP_URL}/api/auth/login`);
    assert.equal(seenCalls[1]?.method, 'POST');
    assert.equal(result.warnings?.length, 0);
  } finally {
    globalThis.fetch = origFetch;
  }
});

test('buildCompactErpDigest extracts workItems, receivedRows, consumedRows, requirementItems, missingTodayReports, and 7-day trends', () => {
  const now = new Date('2026-12-30T08:00:00.000Z');
  const digest = buildCompactErpDigest(
    {
      state: {
        workspace: {
          projects: [
            { id: 'p1', code: 'JCG-01', name: 'Kaushaltar Residence', engineer: 'Prabin R.', status: 'Active' },
            { id: 'p2', code: 'JCG-02', name: 'Gatthaghar Villa', engineer: 'Rojal', status: 'Active' },
            { id: 'p3', code: 'JCG-03', name: 'Khumaltar Site', engineer: 'Milan', status: 'Active' },
          ],
        },
        reports: [
          {
            id: 'r1',
            date: '2026-12-30',
            projectId: 'p1',
            weather: 'Clear',
            status: 'Submitted',
            workItems: [{ work: '1st floor slab dhalan prep', status: 'In Progress' }, 'Rebar tying'],
            receivedRows: [{ material: 'OPC Cement', qty: 100, unit: 'bags' }],
            consumedRows: [{ material: 'TMT 12mm', qty: 1.5, unit: 'tons' }],
            requirementRows: [{ item: 'Gitti', qty: 2, unit: 'tippers' }, { item: 'Baluwa', qty: 1, unit: 'tipper' }],
            problems: 'Low baluwa stock before dhalan',
            manpowerNote: '12 mistri/labor',
          },
          {
            id: 'r2',
            date: '2026-12-27',
            projectId: 'p2',
            workItems: ['Column shuttering'],
            problems: 'Waiting for drawing',
          },
          {
            id: 'r3',
            date: '2026-12-26',
            projectId: 'p2',
            workItems: ['Starter concrete'],
            problems: 'No cement',
          },
          // Older than 7 days — should NOT be in sevenDayTrends, but SHOULD still give lastReportDate for missingTodayReports
          {
            id: 'r4',
            date: '2026-12-10',
            projectId: 'p3',
            workItems: ['Excavation'],
          },
          // Extra reports to verify max 7 days cap per project
          ...Array.from({ length: 8 }, (_, idx) => ({
            id: `r-cap-${idx}`,
            date: `2026-12-${String(29 - idx).padStart(2, '0')}`,
            projectId: 'p1',
            workItems: [`Day task ${idx}`],
          })),
        ],
        records: [],
      },
      stockAll: {
        asOf: '2026-12-30T07:50:00Z',
        transfersWaiting: 1,
        materials: [
          {
            key: 'baluwa',
            name: 'Baluwa',
            unit: 'tippers',
            category: 'Aggregate',
            total: 0,
            minimum: 2,
            siteCount: 1,
            sites: { p1: 0 },
          },
        ],
      },
      notifications: [],
      weeklyReports: [],
      verification: [],
      leave: { rows: [] },
      managerAttendance: { today: '2026-12-30', rows: [] },
    },
    { now, timeZone: 'Asia/Kathmandu' }
  );

  // Full 48h report extraction
  const todayRep = digest.reports.find((r) => r.id === 'r1');
  assert.ok(todayRep);
  assert.deepEqual(todayRep.workItems, ['1st floor slab dhalan prep (In Progress)', 'Rebar tying']);
  assert.equal(todayRep.receivedSummary, 'OPC Cement 100 bags');
  assert.equal(todayRep.consumedSummary, 'TMT 12mm 1.5 tons');
  assert.deepEqual(todayRep.requirementItems, ['Gitti 2 tippers', 'Baluwa 1 tipper']);

  // Deterministic missingTodayReports + daysSinceLastReport
  assert.equal(digest.metrics.missingReportsCount, 2);
  assert.ok(digest.missingTodayReports);
  assert.equal(digest.missingTodayReports.length, 2);
  assert.equal(digest.missingTodayReports[0].project, 'Khumaltar Site');
  assert.equal(digest.missingTodayReports[0].daysSinceLastReport, 20);
  assert.equal(digest.missingTodayReports[1].project, 'Gatthaghar Villa');
  assert.equal(digest.missingTodayReports[1].daysSinceLastReport, 3);

  // 7-day trend compaction & bounds (max 7 days/project)
  assert.ok(digest.sevenDayTrends);
  const gatTrend = digest.sevenDayTrends.find((t) => t.project === 'Gatthaghar Villa');
  assert.ok(gatTrend);
  assert.equal(gatTrend.problemDays7d, 2);
  assert.equal(gatTrend.reportCount7d, 2);
  const kauTrend = digest.sevenDayTrends.find((t) => t.project === 'Kaushaltar Residence');
  assert.ok(kauTrend);
  assert.equal(kauTrend.days.length, 7); // capped at 7
  assert.equal(digest.sevenDayTrends.find((t) => t.project === 'Khumaltar Site'), undefined);

  // Deterministic lastSiteReports captures actual latest report per active site even if >7 days old
  assert.ok(digest.lastSiteReports);
  assert.equal(digest.lastSiteReports.length, 3);
  const khumLast = digest.lastSiteReports.find((r) => r.project === 'Khumaltar Site');
  assert.ok(khumLast);
  assert.equal(khumLast.lastReportDate, '2026-12-10');
  assert.equal(khumLast.daysSinceLastReport, 20);
  assert.deepEqual(khumLast.workItems, ['Excavation']);

  // Fallback PM briefing includes missing reports, SOP-grounded sitePlans, engineer WhatsApp messages, Simon brief, and Procurement list
  const pmSites = [
    { id: 'site-kaushaltar', name: 'Kaushaltar', engineer_name: 'Prabin R.' },
    { id: 'site-gatthaghar', name: 'Gatthaghar', engineer_name: 'Rojal' },
    { id: 'site-khumaltar', name: 'Khumaltar', engineer_name: 'Milan' },
  ];
  const fallback = buildFallbackErpInsights(digest, '503 overload', pmSites);
  assert.ok(fallback.pmBriefing.redFlags.some((f) => f.category === 'Missing Report' && f.siteId === 'site-khumaltar'));
  assert.ok(fallback.pmBriefing.redFlags.some((f) => f.category === 'Material Risk' && f.severity === 'Critical'));
  assert.ok(fallback.pmBriefing.sitePlans && fallback.pmBriefing.sitePlans.length === 3);
  const kauPlan = fallback.pmBriefing.sitePlans.find((p) => p.project === 'Kaushaltar Residence');
  assert.ok(kauPlan);
  assert.equal(kauPlan.siteId, 'site-kaushaltar');
  assert.ok(kauPlan.matchedSopCodes.includes('HP-06'));
  assert.ok(kauPlan.matchedSopCodes.includes('CURING-SLAB'));
  assert.ok(kauPlan.matchedSopCodes.includes('RATIO-1:2:3'));
  assert.ok(kauPlan.actionPlan.length >= 2);
  const khumPlan = fallback.pmBriefing.sitePlans.find((p) => p.project === 'Khumaltar Site');
  assert.ok(khumPlan);
  assert.ok(khumPlan.matchedSopCodes.includes('HP-01/HP-02'));
  const prabinDir = fallback.pmBriefing.engineerDirectives.find((d) => d.engineer === 'Prabin R.');
  assert.ok(prabinDir);
  assert.ok(prabinDir.sopRefs && prabinDir.sopRefs.includes('HP-06'));
  assert.ok(prabinDir.sopPlan && prabinDir.sopPlan.length > 0);
  const rojalDir = fallback.pmBriefing.engineerDirectives.find((d) => d.engineer === 'Rojal');
  assert.ok(rojalDir);
  assert.match(rojalDir.whatsappMessage, /Gatthaghar Villa/);
  assert.match(rojalDir.whatsappMessage, /pani halne|saria|dhalan|mistri/i);
  assert.match(fallback.pmBriefing.simonBrief.copyText, /JCG Daily Update/);
  assert.match(fallback.pmBriefing.procurementList.copyText, /Baluwa/);
});

test('lastSiteReports prefers richer same-day report and inferSopGuidance matches masonry, plumbing, and waterproofing', () => {
  const now = new Date('2026-12-30T08:00:00.000Z');
  const digest = buildCompactErpDigest(
    {
      state: {
        workspace: {
          projects: [
            { id: 'p1', code: 'JCG-01', name: 'Wall Site', engineer: 'Basu', status: 'Active' },
            { id: 'p2', code: 'JCG-02', name: 'Pipe Site', engineer: 'Rojal', status: 'Active' },
            { id: 'p3', code: 'JCG-03', name: 'Bath Site', engineer: 'Milan', status: 'Active' },
          ],
        },
        reports: [
          { id: 'r1-empty', date: '2026-12-28', projectId: 'p1', workItems: [] },
          {
            id: 'r1-rich',
            date: '2026-12-28',
            projectId: 'p1',
            workItems: ['9 inch brick jodai', 'Internal plaster'],
            problems: 'Low brick count',
          },
          { id: 'r2', date: '2026-12-29', projectId: 'p2', workItems: ['CPVC plumbing pressure test'] },
          { id: 'r3', date: '2026-12-20', projectId: 'p3', workItems: ['Bathroom waterproofing membrane'] },
        ],
        records: [],
      },
      stockAll: null,
      notifications: [],
      weeklyReports: [],
      verification: [],
      leave: { rows: [] },
      managerAttendance: { today: '2026-12-30', rows: [] },
    },
    { now, timeZone: 'Asia/Kathmandu' }
  );

  const wallLast = digest.lastSiteReports?.find((r) => r.project === 'Wall Site');
  assert.ok(wallLast);
  assert.deepEqual(wallLast.workItems, ['9 inch brick jodai', 'Internal plaster']);
  assert.equal(wallLast.problems, 'Low brick count');

  const fb = buildFallbackErpInsights(digest);
  const plans = fb.pmBriefing.sitePlans ?? [];
  assert.ok(plans.find((p) => p.project === 'Wall Site')?.matchedSopCodes.includes('HP-07'));
  assert.ok(plans.find((p) => p.project === 'Pipe Site')?.matchedSopCodes.includes('HP-08'));
  assert.ok(plans.find((p) => p.project === 'Bath Site')?.matchedSopCodes.includes('HP-09'));
});

test('matchProjectToSiteId and sanitizePmBriefing validate site IDs, site_plans, sopRefs/sopPlan, and backward compatibility', async () => {
  const { matchProjectToSiteId, sanitizePmBriefing } = await import('./erp-server.ts');
  const sites = [
    { id: 'site-kaushaltar', name: 'Kaushaltar', engineer_name: 'Prabin R.' },
    { id: 'site-kapan', name: 'Kapan', engineer_name: 'Prabin R.' },
  ];

  assert.equal(matchProjectToSiteId('Kaushaltar Residence', sites), 'site-kaushaltar');
  assert.equal(matchProjectToSiteId('kapan', sites), 'site-kapan');
  assert.equal(matchProjectToSiteId('Unknown Site XYZ', sites), '');

  const legacyDigest = buildCompactErpDigest(
    {
      state: { workspace: { projects: [] }, reports: [], records: [] },
      stockAll: null,
      notifications: null,
      weeklyReports: null,
      verification: null,
      leave: null,
      managerAttendance: null,
    },
    { now: new Date('2026-12-30T08:00:00Z'), timeZone: 'Asia/Kathmandu' }
  );
  const fb = buildFallbackErpInsights(legacyDigest, undefined, sites);

  const sanitized = sanitizePmBriefing(
    {
      red_flags: [
        {
          severity: 'Critical',
          category: 'Quality / Curing',
          project: 'Kaushaltar Residence',
          siteId: 'bogus-id',
          engineer: 'Prabin R.',
          title: '1st floor slab dhalan needs curing timer',
          evidence: 'Reported in WhatsApp & DSR',
          assumption: 'No active timer found',
          suggestedActionType: 'timer',
          suggestedTitle: '1st floor slab curing',
          suggestedElementType: 'Slab',
          suggestedElementLabel: '1st Floor Slab',
          suggestedCastDate: '2026-12-30',
        },
        {
          severity: 'INVALID_SEV',
          category: 'INVALID_CAT',
          project: 'Kapan',
          siteId: '',
          engineer: 'Prabin R.',
          title: 'Low sand stock',
          evidence: 'Only 1 tipper',
          assumption: 'May halt jodai',
          suggestedActionType: 'INVALID_ACTION',
          suggestedTitle: 'Order sand',
          blockerCategory: 'Material',
        },
      ],
      site_plans: [
        {
          project: 'Kaushaltar Residence',
          siteId: 'wrong-id',
          engineer: 'Prabin R.',
          lastReportDate: '2026-12-30',
          daysSinceLastReport: 0,
          stageSummary: 'Slab dhalan prep',
          matchedSopCodes: ['HP-06', 'CURING-SLAB'],
          actionPlan: ['Verify crank & cover blocks', 'Start 21d curing timer after pour'],
          engineerDirective: 'Check saria spacing before dhalan.',
          nextChecks: ['75% water tank', 'PPE helmets'],
          suggestedActionType: 'timer',
          suggestedTitle: 'Kaushaltar 1st floor slab curing',
          suggestedElementType: 'Slab',
          suggestedElementLabel: '1st Floor Slab',
          suggestedCastDate: '2026-12-30',
        },
      ],
      engineer_directives: [
        {
          engineer: 'Prabin R.',
          sites: ['Kaushaltar Residence'],
          missingReports: [],
          priorities: ['Verify HP-06 before dhalan'],
          watchOuts: ['Rain forecast'],
          sopRefs: ['HP-06', 'CURING-SLAB'],
          sopPlan: ['Inspect rebar & conduits', 'Track 3d ponding after pour'],
          whatsappMessage: 'Namaste Prabin ji, check HP-06 before dhalan.',
        },
      ],
      cross_check_findings: [
        { type: 'Mismatch', project: 'Kaushaltar', detail: 'Pour on WA missing in ERP' },
      ],
    },
    legacyDigest,
    fb.pmBriefing,
    sites
  );

  assert.equal(sanitized.redFlags.length, 2);
  assert.equal(sanitized.redFlags[0].siteId, 'site-kaushaltar'); // bogus ID replaced by matched site
  assert.equal(sanitized.redFlags[0].suggestedElementType, 'Slab');
  assert.equal(sanitized.redFlags[1].siteId, 'site-kapan');
  assert.equal(sanitized.redFlags[1].severity, 'Medium'); // invalid clamped
  assert.equal(sanitized.redFlags[1].category, 'Slow Progress / Manpower'); // invalid clamped
  assert.equal(sanitized.redFlags[1].suggestedActionType, 'note'); // invalid clamped
  assert.ok(sanitized.sitePlans && sanitized.sitePlans.length === 1);
  assert.equal(sanitized.sitePlans[0].siteId, 'site-kaushaltar'); // bogus ID replaced
  assert.deepEqual(sanitized.sitePlans[0].matchedSopCodes, ['HP-06', 'CURING-SLAB']);
  assert.equal(sanitized.sitePlans[0].actionPlan.length, 2);
  assert.equal(sanitized.sitePlans[0].nextChecks.length, 2);
  assert.equal(sanitized.engineerDirectives.length, 1);
  assert.deepEqual(sanitized.engineerDirectives[0].sopRefs, ['HP-06', 'CURING-SLAB']);
  assert.equal(sanitized.engineerDirectives[0].sopPlan?.length, 2);
  assert.equal(sanitized.crossCheckFindings.length, 1);
  assert.equal(sanitized.crossCheckFindings[0].type, 'Mismatch');
});
