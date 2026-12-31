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
