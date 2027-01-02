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
import {
  buildDeterministicEngineerDispatches,
  buildDeterministicSiteAnalysis,
  buildFallbackErpInsights,
  extractAutoPinnedAppointments,
  normalizeLocationCluster,
  sanitizeManualPins,
  sanitizeSiteAnalysis,
} from './erp-server.ts';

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

test('buildCompactErpDigest auto-detects object-map dailyReports, DD/MM/YYYY dates, Draft/Submitted/Approved, snake_case keys, and emits safe reportDiagnostics', () => {
  const now = new Date('2026-12-31T11:15:00.000Z'); // 17:00 NPT on Dec 31, 2026
  const digest = buildCompactErpDigest(
    {
      state: {
        workspace: {
          projects: [
            { id: 'p1', code: 'JCG-01', name: 'Kaushaltar Residence', location: 'Kaushaltar, Bhaktapur', engineer: 'Prabin', status: 'Active' },
            { id: 'p2', code: 'JCG-02', name: 'Gatthaghar Villa', location: 'Gatthaghar, Bhaktapur', engineer: 'Prabin', status: 'Active' },
            { id: 'p3', code: 'JCG-03', name: 'Balkot Height', location: 'Balkot, Bhaktapur', engineer: 'Rojal', status: 'Active' },
            { id: 'p4', code: 'JCG-04', name: 'Lalitpur Hub', location: 'Satdobato, Lalitpur', engineer: 'Milan', status: 'Active' },
          ],
        },
        dailyReports: {
          a: {
            id: 'dr-1',
            report_date: '31/12/2026',
            project_id: 'p1',
            status: 'Draft',
            work_items: ['1st floor slab dhalan prep'],
          },
          b: {
            id: 'dr-2',
            report_date: '2026/12/31',
            code: 'JCG-02',
            status: 'Submitted',
            work_items: ['Column shuttering'],
          },
          c: {
            id: 'dr-3',
            report_date: '2026-12-31T09:30:00Z',
            siteName: 'Balkot Height Site', // unique substring match
            status: 'Approved',
            work_items: ['Brick jodai'],
          },
          d: {
            id: 'dr-deleted',
            report_date: '2026-12-31',
            project_id: 'p4',
            status: 'Draft',
            deleted: true,
            work_items: ['Should ignore'],
          },
          e: {
            id: 'dr-old',
            report_date: '28/12/2026',
            project_id: 'p4',
            status: 'Submitted',
            work_items: ['Excavation & PCC'],
          },
          f: {
            id: 'dr-unmatched',
            report_date: '2026-12-31',
            projectName: 'Mystery Villa',
            status: 'Draft',
            work_items: ['Unknown site work'],
          },
        },
        records: [],
      },
      stockAll: null,
      notifications: [],
      weeklyReports: [],
      verification: [],
      leave: { rows: [] },
      managerAttendance: { today: '2026-12-31', rows: [] },
    },
    { now, timeZone: 'Asia/Kathmandu' }
  );

  assert.equal(digest.snapshotDate, '2026-12-31');
  assert.equal(digest.metrics.todayReportsCount, 4); // 3 active-site reports + 1 unmatched dated today (deleted excluded)
  assert.equal(digest.metrics.missingReportsCount, 1); // p4 only has Dec 28
  assert.ok(digest.reportDiagnostics);
  assert.equal(digest.reportDiagnostics.reportSource, 'state.dailyReports');
  assert.equal(digest.reportDiagnostics.totalRawReports, 6); // raw container length before filtering deleted
  assert.equal(digest.reportDiagnostics.reportsMatchedToday, 4);
  assert.equal(digest.reportDiagnostics.unmatchedReportCount, 1);
  assert.deepEqual(digest.reportDiagnostics.unmatchedProjectLabels, ['Mystery Villa']);
  assert.equal(digest.reportDiagnostics.statusCounts.Draft, 2);
  assert.equal(digest.reportDiagnostics.statusCounts.Submitted, 2);
  assert.equal(digest.reportDiagnostics.statusCounts.Approved, 1);
  assert.ok(digest.reportDiagnostics.sampleReportKeys.includes('report_date'));
  assert.equal(digest.reportDiagnostics.latestReportDateSeen, '2026-12-31');

  const laliLast = digest.lastSiteReports?.find((r) => r.project === 'Lalitpur Hub');
  assert.ok(laliLast);
  assert.equal(laliLast.lastReportDate, '2026-12-28');
  assert.equal(laliLast.daysSinceLastReport, 3);
  assert.equal(laliLast.isTodayMissing, true);
  assert.equal(laliLast.location, 'Satdobato, Lalitpur');
});

test('fetchJadanErpRawPayloads falls back to GET /api/daily-reports when /api/state has 0 reports', async () => {
  const origFetch = globalThis.fetch;
  const hitUrls: string[] = [];

  globalThis.fetch = (async (input: string | URL | Request) => {
    const url = String(input);
    hitUrls.push(url);
    if (url.endsWith('/sanctum/csrf-cookie')) {
      const respHeaders = new Headers();
      respHeaders.append('set-cookie', 'XSRF-TOKEN=t1; Path=/');
      return new Response(null, { status: 204, headers: respHeaders });
    }
    if (url.endsWith('/api/auth/login')) {
      return new Response(JSON.stringify({ ok: true }), { status: 200 });
    }
    if (url.endsWith('/api/state')) {
      return new Response(JSON.stringify({ workspace: { projects: [] }, reports: [] }), { status: 200 });
    }
    if (url.endsWith('/api/daily-reports')) {
      return new Response(
        JSON.stringify({ data: [{ id: 'fb-1', date: '2026-12-31', projectId: 'p1', status: 'Submitted' }] }),
        { status: 200 }
      );
    }
    return new Response(JSON.stringify([]), { status: 200 });
  }) as typeof fetch;

  try {
    const raw = await fetchJadanErpRawPayloads({
      baseUrl: DEFAULT_ERP_URL,
      email: 'pm@jcg.example',
      password: 'secret',
    });
    assert.ok(hitUrls.some((u) => u.endsWith('/api/daily-reports')));
    assert.equal(raw.fallbackReportEndpoint, '/api/daily-reports');
    assert.equal(raw.fallbackReports?.length, 1);
  } finally {
    globalThis.fetch = origFetch;
  }
});

test('15-site latest reports, pinning, clustering, and deterministic engineer dispatch cover every engineer & site', () => {
  const now = new Date('2026-12-31T11:00:00.000Z'); // Dec 31 NPT
  const engineers = ['Prabin', 'Rojal', 'Milan'];
  const projects = Array.from({ length: 15 }, (_, i) => {
    const eng = engineers[i % engineers.length];
    const cluster = i % 2 === 0 ? 'Kaushaltar, Bhaktapur' : 'Satdobato, Lalitpur';
    return {
      id: `p${i + 1}`,
      code: `JCG-${String(i + 1).padStart(2, '0')}`,
      name: `Site ${i + 1}`,
      location: cluster,
      engineer: eng,
      status: 'Active',
    };
  });

  // 8 sites uploaded Dec 31; remaining 7 sites have older Dec 28 / Dec 30 reports
  const reports = projects.map((p, i) => ({
    id: `r-${i + 1}`,
    date: i < 8 ? '2026-12-31' : i < 12 ? '2026-12-30' : '2026-12-28',
    projectId: p.id,
    status: i % 3 === 0 ? 'Draft' : i % 3 === 1 ? 'Submitted' : 'Approved',
    workItems: [
      i === 3
        ? '1st floor slab dhalan casting'
        : i === 6
          ? 'Plumbing pressure test'
          : i === 10
            ? '9 inch brick jodai'
            : 'Routine shuttering & cleaning',
    ],
    ...(i === 9 ? { decisions: 'Client visit inspection at 11:00 am' } : {}),
  }));

  const digest = buildCompactErpDigest(
    {
      state: { workspace: { projects }, reports, records: [] },
      stockAll: null,
      notifications: [],
      weeklyReports: [],
      verification: [],
      leave: { rows: [] },
      managerAttendance: { today: '2026-12-31', rows: [] },
    },
    { now, timeZone: 'Asia/Kathmandu' }
  );

  assert.equal(digest.activeProjects.length, 15);
  assert.equal(digest.metrics.todayReportsCount, 8);
  assert.equal(digest.metrics.missingReportsCount, 7);
  assert.equal(digest.lastSiteReports?.length, 15);
  assert.equal(digest.lastSiteReports?.filter((r) => r.isTodayMissing).length, 7);

  assert.equal(normalizeLocationCluster('Kaushaltar, Bhaktapur', 'Site 1'), 'Kaushaltar');
  const manualPins = sanitizeManualPins([
    {
      engineer: 'Prabin',
      project: 'Site 10', // Also has an Auto-ERP mention at 11:00 am — manual must win!
      startTime: '14:00',
      endTime: '15:00',
      reason: 'PM pinned client handover walkthrough',
    },
  ]);
  assert.equal(manualPins.length, 1);
  assert.equal(manualPins[0].source, 'Manual');

  const mergedPins = extractAutoPinnedAppointments(
    digest,
    [
      {
        at: '2026-12-31T06:00',
        sender: 'Rojal',
        group: 'JCG Sites',
        site: 'Site 2',
        summary: 'Municipality inspection meeting at 11:30 am today',
      },
    ],
    manualPins
  );
  // Manual pin for Prabin/Site 10 preserved (Auto-ERP duplicate skipped) + Auto-WhatsApp pin added for Rojal/Site 2
  const site10Pins = mergedPins.filter((p) => p.project === 'Site 10');
  assert.equal(site10Pins.length, 1);
  assert.equal(site10Pins[0].startTime, '14:00');
  assert.equal(site10Pins[0].source, 'Manual');
  assert.ok(mergedPins.some((p) => p.project === 'Site 2' && p.source === 'Auto-WhatsApp' && p.startTime === '11:30'));

  const fb = buildFallbackErpInsights(digest, undefined, [], mergedPins);
  const dispatches = buildDeterministicEngineerDispatches(digest, fb.pmBriefing.sitePlans ?? [], mergedPins, []);
  assert.equal(dispatches.length, 3); // All 3 engineers scheduled

  const allScheduledProjects = new Set(dispatches.flatMap((d) => d.slots.map((s) => s.project)));
  assert.equal(allScheduledProjects.size, 15); // Every single one of the 15 sites appears!

  const prabin = dispatches.find((d) => d.engineer === 'Prabin');
  assert.ok(prabin);
  // Site 4 (dhalan) prioritized as Concrete Pour, Site 10 locked at 14:00-15:00 as Manual pin
  const site4Slot = prabin.slots.find((s) => s.project === 'Site 4');
  assert.ok(site4Slot);
  assert.equal(site4Slot.priorityTag, 'Concrete Pour');
  assert.equal(site4Slot.startTime, '09:00');
  const site10Slot = prabin.slots.find((s) => s.project === 'Site 10');
  assert.ok(site10Slot);
  assert.equal(site10Slot.isPinned, true);
  assert.equal(site10Slot.startTime, '14:00');
  assert.equal(site10Slot.endTime, '15:00');
  assert.equal(site10Slot.isTodayDsrMissing, true);
  assert.equal(site10Slot.sourceReportDate, '2026-12-30');
  assert.match(prabin.whatsappSchedule, /09:00–10:30/);
  assert.match(prabin.whatsappSchedule, /dhalan|pani halne|saria|mistri/i);

  // Verify every slot is inside 09:00–17:00
  for (const d of dispatches) {
    for (const s of d.slots) {
      assert.ok(s.startTime >= '09:00' && s.endTime <= '17:00', `Out of bounds: ${s.startTime}-${s.endTime}`);
    }
  }
});

test('sanitizePmBriefing validates engineer_dispatches and restores omitted active engineers', async () => {
  const { sanitizePmBriefing } = await import('./erp-server.ts');
  const now = new Date('2026-12-31T10:00:00Z');
  const digest = buildCompactErpDigest(
    {
      state: {
        workspace: {
          projects: [
            { id: 'p1', code: 'JCG-01', name: 'Site Alpha', location: 'Kapan', engineer: 'Prabin', status: 'Active' },
            { id: 'p2', code: 'JCG-02', name: 'Site Beta', location: 'Balkot', engineer: 'Rojal', status: 'Active' },
          ],
        },
        reports: [
          { id: 'r1', date: '2026-12-28', projectId: 'p1', workItems: ['Slab dhalan'] },
        ],
        records: [],
      },
      stockAll: null,
      notifications: [],
      weeklyReports: [],
      verification: [],
      leave: { rows: [] },
      managerAttendance: { today: '2026-12-31', rows: [] },
    },
    { now, timeZone: 'Asia/Kathmandu' }
  );
  const pins = sanitizeManualPins([
    { engineer: 'Prabin', project: 'Site Alpha', startTime: '10:30', endTime: '12:00', reason: 'Slab pour check' },
  ]);
  const fb = buildFallbackErpInsights(digest, undefined, [{ id: 's1', name: 'Site Alpha', engineer_name: 'Prabin' }], pins);

  // AI omits Rojal and returns an invalid priorityTag for Site Alpha
  const sanitized = sanitizePmBriefing(
    {
      engineer_dispatches: [
        {
          engineer: 'Prabin',
          locationClusters: ['Kapan'],
          assignedSites: ['Site Alpha'],
          missingReports: ['Site Alpha'],
          slots: [
            {
              startTime: '10:30',
              endTime: '12:00',
              project: 'Site Alpha',
              siteId: 'bad-id',
              location: 'Kapan',
              visitReason: 'Check dhalan',
              priorityTag: 'INVALID_TAG',
              sourceReportDate: '2026-12-28',
              isUsingStaleReport: false,
              isTodayDsrMissing: false,
              sopCodes: ['HP-06'],
              dutyChecklist: ['Check cover blocks'],
              considerations: ['Tripal ready'],
              isPinned: false,
            },
          ],
          whatsappSchedule: 'Good morning Prabin ji — 10:30–12:00 Site Alpha dhalan.',
        },
      ],
    },
    digest,
    fb.pmBriefing,
    [{ id: 's1', name: 'Site Alpha', engineer_name: 'Prabin' }],
    pins
  );

  assert.equal(sanitized.engineerDispatches?.length, 2); // Rojal restored from fallback!
  const prabin = sanitized.engineerDispatches?.find((d) => d.engineer === 'Prabin');
  assert.ok(prabin);
  assert.equal(prabin.slots[0].siteId, 's1');
  assert.equal(prabin.slots[0].priorityTag, 'Pinned'); // invalid clamped to Pinned because pin matched
  assert.equal(prabin.slots[0].isPinned, true);
  assert.equal(prabin.slots[0].pinSource, 'Manual');
  assert.equal(prabin.slots[0].isUsingStaleReport, true); // recomputed from 2026-12-28 vs 2026-12-31
  assert.equal(prabin.slots[0].isTodayDsrMissing, true); // recomputed from missingTodayReports
  assert.ok(sanitized.engineerDispatches?.some((d) => d.engineer === 'Rojal'));
  // Derived engineerDirectives automatically match engineerDispatches when AI omits engineer_directives
  assert.equal(sanitized.engineerDirectives.length, 2);
  const prabinDir = sanitized.engineerDirectives.find((d) => d.engineer === 'Prabin');
  assert.ok(prabinDir);
  assert.match(prabinDir.whatsappMessage, /Site Alpha dhalan/);
  assert.ok(prabinDir.sopRefs?.includes('HP-06'));
});

test('lossless Thimi Residence DSR extraction, 3-report history, concrete column detection, and date-shift analysis', () => {
  // Reading Dec 31 report on Jan 1 (2027-01-01 NPT)
  const now = new Date('2027-01-01T02:00:00.000Z');
  const digest = buildCompactErpDigest(
    {
      state: {
        workspace: {
          projects: [
            {
              id: 'p-thimi',
              code: 'JCG-TH',
              name: 'Thimi Residence',
              location: 'Thimi, Madhyapur Thimi Municipality',
              engineer: 'Rojal',
              status: 'Active',
            },
          ],
        },
        reports: [
          {
            id: 'r-dec31-empty',
            date: '2026-12-31',
            projectId: 'p-thimi',
            status: 'Draft',
          },
          {
            id: 'r-dec31-full',
            date: '2026-12-31',
            projectId: 'p-thimi',
            status: 'Submitted',
            manpower: {
              total: 8,
              skilled: 4,
              unskilled: 4,
              details: '8 civil',
            },
            workCompleted: ['Shuttering alignment & rebar tying'],
            workPlanToday: ['Concreting of 6 ground floor column', 'Tree cutting'],
            workPlanTomorrow: ['Compound wall continue'],
            materialStock: {
              'OPC cement': '42 bags',
              Sand: '3 tip',
              Aggregate: '3 tip',
              Bricks: '3,000 piece',
              'Dandi 8/12/20mm': '1.2 ton',
              'Binding wire': '25 kg',
            },
            receivedRows: [{ item: 'OPC cement', qty: 20, unit: 'bags' }],
            extraSiteNote: 'Clear fallen branch near neighbor gate https://secret.example.com/tok?api_key=abc123',
          },
          {
            id: 'r-dec30',
            date: '2026-12-30',
            projectId: 'p-thimi',
            status: 'Approved',
            workCompleted: ['Column starter pour'],
          },
          {
            id: 'r-dec29',
            date: '2026-12-29',
            projectId: 'p-thimi',
            status: 'Submitted',
            workCompleted: ['Column rebar binding'],
          },
          {
            id: 'r-dec28',
            date: '2026-12-28',
            projectId: 'p-thimi',
            status: 'Approved',
            workCompleted: ['Older report beyond 3-report cap'],
          },
        ],
        records: [],
      },
      stockAll: null,
      notifications: [],
      weeklyReports: [],
      verification: [],
      leave: { rows: [] },
      managerAttendance: { today: '2027-01-01', rows: [] },
    },
    { now, timeZone: 'Asia/Kathmandu' }
  );

  assert.equal(digest.snapshotDate, '2027-01-01');
  const hist = digest.siteReportHistories?.['Thimi Residence'];
  assert.ok(hist);
  assert.equal(hist.length, 3); // Capped at 3 unique dates
  assert.equal(hist[0].date, '2026-12-31'); // Richest Dec 31 report won tie-break
  assert.equal(hist[1].date, '2026-12-30');
  assert.equal(hist[2].date, '2026-12-29');

  const latest = hist[0];
  assert.equal(latest.daysSinceSnapshot, 1);
  assert.equal(latest.manpower?.total, 8);
  assert.equal(latest.manpower?.skilled, 4);
  assert.equal(latest.manpower?.unskilled, 4);
  assert.match(latest.manpower?.details || '', /8 civil/);
  assert.deepEqual(latest.workPlanToday, ['Concreting of 6 ground floor column', 'Tree cutting']);
  assert.deepEqual(latest.workPlanTomorrow, ['Compound wall continue']);
  assert.ok(latest.materialStock.some((s) => /OPC cement/i.test(s) && /42/.test(s)));
  assert.ok(latest.receivedItems.some((s) => /OPC cement/i.test(s) && /20/.test(s)));
  const rawFallback = latest.rawFallbackText ?? '';
  assert.ok(rawFallback.includes('Clear fallen branch'));
  assert.ok(!rawFallback.includes('https://'), 'URLs must be stripped from rawFallbackText');
  assert.ok(!rawFallback.includes('abc123'), 'Potential tokens must be stripped from rawFallbackText');

  const pmSites = [{ id: 'site-thimi', name: 'Thimi Residence', engineer_name: 'Rojal' }];
  const project = digest.activeProjects[0];
  const analysis = buildDeterministicSiteAnalysis(project, hist, digest, pmSites);

  assert.equal(analysis.siteId, 'site-thimi');
  assert.equal(analysis.priorityTag, 'Concrete Pour'); // Must NOT be downgraded to Routine QC / HP-07
  assert.ok(analysis.matchedSopCodes.includes('HP-04'));
  assert.ok(analysis.matchedSopCodes.includes('CURING-COL'));
  assert.ok(!analysis.matchedSopCodes.includes('HP-07'));
  assert.equal(analysis.concreteDetected.detected, true);
  assert.equal(analysis.concreteDetected.elementType, 'Column/Beam');
  assert.match(analysis.concreteDetected.elementLabel || '', /6 ground floor column/i);
  assert.equal(analysis.concreteDetected.estimatedCastDate, '2026-12-31');
  assert.match(analysis.shiftedInterpretation, /shifted forward/i);
  assert.match(analysis.shiftedInterpretation, /Compound wall continue/i);
  assert.equal(analysis.materialCheck.status, 'Tight');
  assert.ok(analysis.watchOuts.some((w) => w.source === 'AI Advice' && /tree cutting/i.test(w.text)));
  assert.ok(analysis.suggestedActions.some((a) => a.type === 'timer' && a.elementType === 'Column/Beam'));

  // sanitizeSiteAnalysis validates enums and falls back safely
  const sanitized = sanitizeSiteAnalysis(
    {
      priorityTag: 'BOGUS_PRIORITY',
      concreteDetected: {
        detected: true,
        elementType: 'INVALID_TYPE',
        elementLabel: '6 GF Columns',
        estimatedCastDate: 'not-a-date',
        summary: 'Verify pour completion',
      },
      materialCheck: {
        status: 'BOGUS_STATUS',
        summary: '42 bags cement covers columns tightly',
        keyQuantities: ['OPC cement: 42 bags'],
      },
      checklist: [
        { source: 'SOP', sopCode: 'CURING-COL', text: 'Cure 10d with wet gunny bag' },
        { source: 'GUESS', text: 'Check wire clearance for tree cutting' },
      ],
      watchOuts: [{ source: 'OTHER', text: 'Inspect honeycombing after de-shutter' }],
      suggestedActions: [
        { type: 'timer', title: '6 GF Columns curing', elementType: 'Column/Beam', castDate: '2026-12-31' },
        { type: 'invalid_action', title: 'Call mistri' },
      ],
    },
    analysis,
    'gemini-3.5-flash-lite'
  );

  assert.equal(sanitized.modelUsed, 'gemini-3.5-flash-lite');
  assert.equal(sanitized.priorityTag, 'Concrete Pour'); // Invalid enum fell back
  assert.equal(sanitized.concreteDetected.elementType, undefined); // Invalid enum omitted
  assert.equal(sanitized.concreteDetected.estimatedCastDate, '2026-12-31'); // Invalid date fell back to latestReportDate
  assert.equal(sanitized.materialCheck.status, 'Tight'); // Invalid enum fell back
  assert.equal(sanitized.checklist[0].source, 'SOP');
  assert.equal(sanitized.checklist[1].source, 'AI Advice'); // Invalid source normalized to AI Advice
  assert.equal(sanitized.watchOuts[0].source, 'AI Advice');
  assert.equal(sanitized.suggestedActions[0].type, 'timer');
  assert.equal(sanitized.suggestedActions[1].type, 'note'); // Invalid action normalized to note
});

test('auto-detects next-day plan keys, logs diagnostics, shifts into today directives, and flags concrete pours', async () => {
  const { formatDirectErpBriefingForAi } = await import('./erp-rag.ts');
  const now = new Date('2027-01-01T08:00:00.000Z');
  const digest = buildCompactErpDigest(
    {
      state: {
        workspace: {
          projects: [
            {
              id: 'p-next',
              code: 'JCG-11',
              name: 'Imadol Heights',
              engineer: 'Rojal',
              status: 'Active',
            },
          ],
        },
        reports: [
          {
            id: 'r-next-1',
            date: '2026-12-31',
            projectId: 'p-next',
            status: 'Submitted',
            workCompleted: ['Shuttering alignment'],
            nextDayPlan: 'Concreting of 6 ground floor columns',
            next_day_plan: ['Concreting of 6 ground floor columns', 'Compound wall brickwork'],
            plan: {
              nextDay: 'Check plumbing sleeves',
            },
            bholiKoWork: 'Arrange mixer machine',
            nextDayPlanUrl: 'https://secret.example.com/file?token=xyz',
            nextDayFlag: true,
          },
        ],
        records: [],
      },
      stockAll: null,
      notifications: [],
      weeklyReports: [],
      verification: [],
      leave: { rows: [] },
      managerAttendance: { today: '2027-01-01', rows: [] },
    },
    { now, timeZone: 'Asia/Kathmandu' }
  );

  const hist = digest.siteReportHistories?.['Imadol Heights'];
  assert.ok(hist && hist.length === 1);
  assert.deepEqual(hist[0].workPlanTomorrow, [
    'Concreting of 6 ground floor columns',
    'Compound wall brickwork',
    'Check plumbing sleeves',
    'Arrange mixer machine',
  ]);

  const detectedKeys = digest.reportDiagnostics?.detectedNextDayPlanKeys ?? [];
  assert.ok(detectedKeys.includes('nextDayPlan'));
  assert.ok(detectedKeys.includes('next_day_plan'));
  assert.ok(detectedKeys.includes('plan.nextDay'));
  assert.ok(detectedKeys.includes('bholiKoWork'));
  assert.ok(!detectedKeys.includes('nextDayFlag'));

  const analysis = buildDeterministicSiteAnalysis(digest.activeProjects[0], hist, digest, []);
  assert.equal(analysis.concreteDetected.detected, true);
  assert.equal(analysis.concreteDetected.elementType, 'Column/Beam');
  assert.match(analysis.shiftedInterpretation, /Next-Day Plan → TODAY/i);
  assert.match(analysis.shiftedInterpretation, /Concreting of 6 ground floor columns/i);
  assert.match(analysis.engineerDirective, /Next-day plan → today:/i);
  assert.match(analysis.engineerDirective, /Compound wall brickwork/i);

  const aiBrief = formatDirectErpBriefingForAi({
    snapshot_date: '2027-01-01',
    created_at: now.toISOString(),
    raw_digest: digest,
  });
  assert.match(aiBrief, /NextDay→Today:/);
  assert.match(aiBrief, /Concreting of 6 ground floor columns/);
});
test('handles empty-array fallback, remarks prose tomorrow extraction, 220-char rows, Staircase today pour, and phonetic site matching', async () => {
  const { ERP_PARSER_VERSION } = await import('./jadan-erp.ts');
  const { matchProjectToSiteId } = await import('./erp-server.ts');

  const now = new Date('2027-01-01T08:00:00.000Z');
  const longTomorrowText =
    'Dhalan for staircase will be done tomorrow and rebar works will be continued tomorrow across first floor slab beams';

  const digest = buildCompactErpDigest(
    {
      state: {
        workspace: {
          projects: [
            {
              id: 'p-kopan',
              code: 'JCG-12',
              name: 'Kopan Residence',
              location: 'Kopan, Kathmandu',
              engineer: 'Praveen Raut',
              status: 'Active',
            },
            {
              id: 'p-nilo',
              code: 'JCG-13',
              name: 'Nilopool Site',
              location: 'Nilopool',
              engineer: 'Praveen Raut',
              status: 'Active',
            },
          ],
        },
        reports: [
          {
            id: 'r-kopan-dec31',
            date: '2026-12-31',
            projectId: 'p-kopan',
            status: 'Submitted',
            // Empty array must NOT block fallback to workCompleted!
            workItems: [],
            workCompleted: ['Staircase waist slab formwork shuttering checked'],
            // Decisions non-empty must NOT silently drop remarks/notes!
            decisions: 'Approved overtime',
            remarks: longTomorrowText,
            notes: 'Confirm vibrator availability',
            // Nested object row > 48 chars must NOT truncate mid-sentence at 48 chars!
            workPlanTomorrow: [{ work: longTomorrowText }],
          },
          {
            id: 'r-nilo-dec31',
            date: '2026-12-31',
            projectId: 'p-nilo',
            status: 'Submitted',
            workCompleted: ['Column rebar binding'],
          },
        ],
        records: [],
      },
      stockAll: null,
      notifications: [],
      weeklyReports: [],
      verification: [],
      leave: { rows: [] },
      managerAttendance: { today: '2027-01-01', rows: [] },
    },
    { now, timeZone: 'Asia/Kathmandu' }
  );

  // Parser version stamped for stale-snapshot banner detection
  assert.equal(digest.reportDiagnostics?.parserVersion, ERP_PARSER_VERSION);

  const hist = digest.siteReportHistories?.['Kopan Residence'];
  assert.ok(hist && hist.length === 1);
  // Empty workItems fell through to workCompleted
  assert.deepEqual(hist[0].workCompleted, ['Staircase waist slab formwork shuttering checked']);
  // Decisions + remarks + notes all preserved
  assert.match(hist[0].decisions, /Approved overtime/);
  assert.match(hist[0].decisions, /Dhalan for staircase/);
  assert.match(hist[0].decisions, /Confirm vibrator availability/);
  // Long object row label preserved past 48 chars without chopping "and rebar works"
  assert.ok(hist[0].workPlanTomorrow.some((line) => line.includes('rebar works will be continued tomorrow')));

  const analysis = buildDeterministicSiteAnalysis(digest.activeProjects[0], hist, digest, [
    { id: 'site-kapan', name: 'Kapan', engineer_name: 'Praveen Raut' },
    { id: 'site-nilopul', name: 'Nilopul', engineer_name: 'Praveen Raut' },
  ]);

  // Phonetic + alias matching links Kopan <-> Kapan and Nilopool <-> Nilopul
  assert.equal(analysis.siteId, 'site-kapan');
  assert.equal(
    matchProjectToSiteId('Nilopool Site', [
      { id: 'site-kapan', name: 'Kapan', engineer_name: 'Praveen Raut' },
      { id: 'site-nilopul', name: 'Nilopul', engineer_name: 'Praveen Raut' },
    ]),
    'site-nilopul'
  );

  // Staircase classified accurately with TODAY's cast date and 15d/21d curing rule
  assert.equal(analysis.priorityTag, 'Concrete Pour');
  assert.equal(analysis.concreteDetected.detected, true);
  assert.equal(analysis.concreteDetected.elementType, 'Staircase');
  assert.equal(analysis.concreteDetected.estimatedCastDate, '2027-01-01');
  assert.match(analysis.headline, /^TODAY: Staircase concrete pour/i);
  assert.ok(analysis.matchedSopCodes.includes('CURING-STAIR'));
  assert.match(analysis.concreteDetected.summary, /15d de-shutter/i);
  assert.match(analysis.engineerDirective, /rebar works will be continued tomorrow/i);
  assert.equal(analysis.suggestedActions[0]?.elementType, 'Staircase');
  assert.equal(analysis.suggestedActions[0]?.castDate, '2027-01-01');

  // Dispatch ranks today's concrete pour at #1 slot for the engineer (after pinned visits)
  const dispatches = buildDeterministicEngineerDispatches(digest, [], [], [
    { id: 'site-kapan', name: 'Kapan', engineer_name: 'Praveen Raut' },
    { id: 'site-nilopul', name: 'Nilopul', engineer_name: 'Praveen Raut' },
  ]);
  assert.equal(dispatches.length, 1);
  assert.equal(dispatches[0].slots[0].project, 'Kopan Residence');
  assert.equal(dispatches[0].slots[0].priorityTag, 'Concrete Pour');
});

test('Nilopul 2083-09-16 BS screenshot regression: resolves BS date to submittedAt, preserves nested arrays & numbered text, flags rebar + staircase dhalan + 19.5 bags OPC + column curing', () => {
  const now = new Date('2027-01-01T08:00:00.000Z');
  const digest = buildCompactErpDigest(
    {
      state: {
        workspace: {
          projects: [
            {
              id: 'p-nilopul',
              code: 'JCG-14',
              name: 'Nilopul',
              location: 'Nilopul',
              engineer: 'Prabin Raut',
              status: 'Active',
            },
          ],
        },
        reports: [
          {
            id: 'r-nilopul-bs',
            date: '2083-09-16 BS',
            submittedAt: '2026-12-31T11:09:00.000Z',
            projectId: 'p-nilopul',
            status: 'Submitted',
            manpower: { total: 3, skilled: 1, unskilled: 2, details: '3 masons' },
            workCompleted: ['Work remained hold for yesterday .'],
            workPlanToday: {
              items: [
                'Deshuttering of column is done at morning and curing is done using jute bags on all the column.',
                'Formwork is completed and rebar work is commence for staircase.',
              ],
            },
            workPlanTomorrow: {
              items: [
                'Rebar work will be completed and dhalan for staircase will also commence tomorrow.',
              ],
            },
            materialStock: { 'OPC cement': '19.5 bags' },
          },
        ],
        records: [],
      },
      stockAll: null,
      notifications: [],
      weeklyReports: [],
      verification: [],
      leave: { rows: [] },
      managerAttendance: { today: '2027-01-01', rows: [] },
    },
    { now, timeZone: 'Asia/Kathmandu' }
  );

  // Must NOT treat 2083-09-16 BS as AD year 2083 — must resolve to submittedAt (2026-12-31)!
  assert.equal(digest.reportDiagnostics?.bsDatesConvertedOrSkipped, 1);
  const hist = digest.siteReportHistories?.['Nilopul'];
  assert.ok(hist && hist.length === 1);
  assert.equal(hist[0].date, '2026-12-31');
  assert.equal(hist[0].daysSinceSnapshot, 1);
  assert.ok(hist[0].workPlanToday.some((s) => /deshuttering of column/i.test(s)));
  assert.ok(hist[0].workPlanTomorrow.some((s) => /rebar work will be completed and dhalan for staircase/i.test(s)));
  assert.ok(hist[0].materialStock.some((s) => /19\.5 bags/i.test(s)));

  const analysis = buildDeterministicSiteAnalysis(digest.activeProjects[0], hist, digest, []);
  assert.equal(analysis.priorityTag, 'Concrete Pour');
  assert.equal(analysis.concreteDetected.detected, true);
  assert.equal(analysis.concreteDetected.elementType, 'Staircase');
  assert.equal(analysis.concreteDetected.estimatedCastDate, '2027-01-01');
  assert.match(analysis.headline, /^TODAY: Staircase concrete pour/i);
  assert.equal(analysis.materialCheck.status, 'Tight');
  assert.ok(analysis.materialCheck.keyQuantities.some((s) => /19\.5 bags/i.test(s)));
  assert.ok(analysis.watchOuts.some((w) => /rebar/i.test(w.text) && /dhalan/i.test(w.text)));
  assert.ok(analysis.watchOuts.some((w) => /jute\/gunny-bag curing/i.test(w.text)));
  assert.match(analysis.engineerDirective, /rebar work will be completed and dhalan for staircase/i);

  // Also verify numbered plain-text report fallback
  const textDigest = buildCompactErpDigest(
    {
      state: {
        workspace: {
          projects: [{ id: 'p-n2', code: 'JCG-15', name: 'Nilopul Text', engineer: 'Prabin Raut', status: 'Active' }],
        },
        reports: [
          {
            id: 'r-n2',
            date: '2026-12-31',
            projectId: 'p-n2',
            rawText: [
              '4. Work plan for today',
              'i. Formwork is completed and rebar work is commence for staircase.',
              '5. Work plan for tomorrow',
              'i. Rebar work will be completed and dhalan for staircase will also commence tomorrow.',
              '6. Material stock',
              'i. OPC cement = 19.5 bags',
            ].join('\n'),
          },
        ],
        records: [],
      },
      stockAll: null,
      notifications: [],
      weeklyReports: [],
      verification: [],
      leave: { rows: [] },
      managerAttendance: { today: '2027-01-01', rows: [] },
    },
    { now, timeZone: 'Asia/Kathmandu' }
  );
  const h2 = textDigest.siteReportHistories?.['Nilopul Text'];
  assert.ok(h2 && h2[0].workPlanTomorrow.some((s) => /dhalan for staircase/i.test(s)));
});

test('ERP v4 extracts project phases, metadata, includedObligations, workspace documents (sanitized), and conservative issueCompletionRecords', async () => {
  const { ERP_PARSER_VERSION } = await import('./jadan-erp.ts');
  assert.equal(ERP_PARSER_VERSION, 4);

  const now = new Date('2027-01-02T08:00:00.000Z');
  const digest = buildCompactErpDigest(
    {
      state: {
        workspace: {
          projects: [
            {
              id: 'p-v4',
              code: 'JCG-40',
              name: 'Sallaghari Villa',
              location: 'Bhaktapur',
              engineer: 'Rojal',
              manager: 'PM',
              status: 'Active',
              client: 'Mr. Shrestha',
              description: '3.5 storey residential RCC frame building',
              projectType: 'Residential RCC',
              constructionMonths: 14,
              signedDate: '2026-09-01',
              startDate: '2026-09-15',
              targetDate: '2027-11-15',
              includedObligations: ['Structure & Masonry', 'MEP rough-in', { title: 'Waterproofing' }],
              phases: [
                { name: 'DPC / Plinth Beam', status: 'Completed', progress: 100, completedDate: '2026-10-20' },
                { name: 'First Floor Slab', progress: 65, startDate: '2026-12-01', targetDate: '2027-01-10' },
                'Electrical Wiring',
              ],
            },
          ],
          documents: [
            {
              id: 'doc-1',
              projectId: 'p-v4',
              name: 'Ground Floor Structural Drawing R3',
              category: 'Drawing',
              kind: 'PDF',
              status: 'Approved',
              version: 'R3',
              note: 'Latest IFC sheet https://secret.example.com/signed?token=abcd1234 api_key=AIzaSy1234567890abcdef',
              url: 'https://private-storage.example.com/file.pdf',
              uploadedAt: '2026-12-20T05:00:00Z',
              createdByName: 'Architect',
            },
            {
              id: 'doc-del',
              projectId: 'p-v4',
              name: 'Obsolete Draft',
              deleted: true,
            },
          ],
        },
        reports: [],
        records: [
          {
            id: 'rec-po',
            reference: 'REQ-100',
            kind: 'material_requisition',
            title: 'Order 50 bags OPC cement',
            status: 'Pending',
            projectId: 'p-v4',
            date: '2027-01-01',
          },
          {
            id: 'rec-transfer',
            reference: 'TRF-200',
            kind: 'transfer',
            summary: 'Shift steel bars',
            status: 'Pending',
            projectId: 'p-v4',
            date: '2027-01-01',
          },
          {
            id: 'rec-snag',
            reference: 'SNG-01',
            kind: 'snag_issue',
            summary: 'Bathroom wall dampness observed',
            status: 'Open',
            projectId: 'p-v4',
            date: '2027-01-02',
            reportedBy: 'Rojal',
          },
          {
            id: 'rec-complete',
            reference: 'CMP-02',
            kind: 'completion',
            summary: 'Plinth beam waterproofing verified',
            status: 'Completed',
            projectId: 'p-v4',
            date: '2026-12-29',
            reportedBy: 'PM',
          },
        ],
      },
      stockAll: null,
      notifications: [],
      weeklyReports: [],
      verification: [],
      leave: { rows: [] },
      managerAttendance: { today: '2027-01-02', rows: [] },
    },
    { now, timeZone: 'Asia/Kathmandu' }
  );

  assert.equal(digest.activeProjects.length, 1);
  const p = digest.activeProjects[0];
  assert.equal(p.client, 'Mr. Shrestha');
  assert.equal(p.projectType, 'Residential RCC');
  assert.equal(p.constructionMonths, 14);
  assert.equal(p.signedDate, '2026-09-01');
  assert.equal(p.startDate, '2026-09-15');
  assert.deepEqual(p.includedObligations, ['Structure & Masonry', 'MEP rough-in', 'Waterproofing']);
  assert.equal(p.phases?.length, 3);
  assert.equal(p.phases?.[0].status, 'Completed');
  assert.equal(p.phases?.[0].completedDate, '2026-10-20');
  assert.equal(p.phases?.[1].status, 'In Progress'); // inferred from progress 65
  assert.equal(p.phases?.[2].name, 'Electrical Wiring');
  assert.equal(p.phases?.[2].status, 'Active');

  // Documents metadata only, deleted excluded, URLs/keys stripped from note
  assert.equal(digest.metrics.documentsCount, 1);
  assert.equal(digest.documents?.length, 1);
  const doc = digest.documents?.[0];
  assert.ok(doc);
  assert.equal(doc.project, 'Sallaghari Villa');
  assert.equal(doc.name, 'Ground Floor Structural Drawing R3');
  assert.equal(doc.version, 'R3');
  assert.ok(!('url' in doc), 'Document URL must never be stored in digest');
  assert.ok(!doc.note.includes('https://'), 'URLs must be stripped from document note');
  assert.ok(!doc.note.includes('AIzaSy'), 'Keys must be stripped from document note');

  // Conservative issue/completion records filter out material requisition & transfer
  assert.equal(digest.metrics.issueCompletionCount, 2);
  assert.equal(digest.issueCompletionRecords?.length, 2);
  assert.deepEqual(
    digest.issueCompletionRecords?.map((r) => r.reference).sort(),
    ['CMP-02', 'SNG-01']
  );
});


