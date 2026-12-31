import { createClient, type SupabaseClient } from '@supabase/supabase-js';
import {
  checkRateLimit,
  getHeaderValue,
  getSupabaseServerConfig,
  timingSafeMatch,
  verifyAiCaller,
  type AiHandlerResult,
} from './ai-server.ts';
import {
  GeminiKeyPoolExhaustedError,
  MIN_RETRY_BUDGET_MS,
  buildGeminiInteractionRequestOptions,
  executeWithModelFallback,
  parseGeminiApiKeys,
  redactPotentialApiKeys,
} from './gemini-keys.ts';
import {
  getWorkingAiKeyStateFromDb,
  persistWorkingAiKeyIndexNonBlocking,
} from './gemini-keys-db.ts';
import {
  buildCompactErpDigest,
  fetchJadanErpRawPayloads,
  getErpConfigFromEnv,
  isErpConfigured,
  type ErpCompactDigest,
} from './jadan-erp.ts';
import { loadServerAppSettings } from './settings-server.ts';
import {
  getGenerationConfigForModel,
  resolveCostEfficientModel,
} from './whatsapp-batch.ts';

export const ERP_SYNC_TOTAL_TIMEOUT_MS = 52_000;
const ERP_DB_QUERY_TIMEOUT_MS = 4_000;

export type ErpActionPriority = 'Critical' | 'High' | 'Medium' | 'Low';
export type ErpActionCategory =
  | 'Approval'
  | 'Blocker'
  | 'Stock'
  | 'Report'
  | 'Verification'
  | 'Leave'
  | 'Notification';

export interface ErpActionItem {
  priority: ErpActionPriority;
  category: ErpActionCategory;
  project: string;
  title: string;
  detail: string;
  owner: string;
}

export interface ErpSnapshotRow {
  id: string;
  snapshot_date: string;
  created_at: string;
  summary_markdown: string;
  metrics: ErpCompactDigest['metrics'];
  action_items: ErpActionItem[];
  raw_digest: ErpCompactDigest;
}

const ERP_INSIGHTS_JSON_SCHEMA = {
  type: 'object',
  additionalProperties: false,
  required: ['summary_markdown', 'action_items'],
  properties: {
    summary_markdown: {
      type: 'string',
      description:
        'Concise executive markdown with 3 sections: ### Executive Daily Summary, ### Urgent Blockers & Approvals, and ### Stock, Leave & Verification Alerts.',
    },
    action_items: {
      type: 'array',
      items: {
        type: 'object',
        additionalProperties: false,
        required: ['priority', 'category', 'project', 'title', 'detail', 'owner'],
        properties: {
          priority: {
            type: 'string',
            enum: ['Critical', 'High', 'Medium', 'Low'],
          },
          category: {
            type: 'string',
            enum: [
              'Approval',
              'Blocker',
              'Stock',
              'Report',
              'Verification',
              'Leave',
              'Notification',
            ],
          },
          project: { type: 'string' },
          title: { type: 'string' },
          detail: { type: 'string' },
          owner: { type: 'string' },
        },
      },
    },
  },
} as const;

const ERP_SYSTEM_INSTRUCTION = [
  'You are the executive operations analyst for JCG PM Command (Jadan Construction Group).',
  'Analyze the provided compact read-only ERP digest and return strictly JSON matching the schema.',
  'Be concrete, factual, and scannable—use exact project names, record references, material names, stock totals vs minimums, and staff names from the digest.',
  'Never invent projects, numbers, approvals, or stock shortages.',
  'In `summary_markdown`, produce three short markdown sections:',
  '### Executive Daily Summary',
  '### Urgent Blockers & Approvals',
  '### Stock, Leave & Verification Alerts',
  'In `action_items`, prioritize up to 15 highest-impact items (Critical first, then High, Medium, Low). Keep titles under 80 chars and details concise (1 sentence).',
].join('\n');

const VALID_PRIORITIES = new Set<ErpActionPriority>([
  'Critical',
  'High',
  'Medium',
  'Low',
]);
const VALID_CATEGORIES = new Set<ErpActionCategory>([
  'Approval',
  'Blocker',
  'Stock',
  'Report',
  'Verification',
  'Leave',
  'Notification',
]);

function createServiceSupabaseClient(): SupabaseClient | null {
  const supaCfg = getSupabaseServerConfig();
  const serviceKey = (process.env.SUPABASE_SERVICE_ROLE_KEY || '').trim();
  if (!supaCfg || !serviceKey) return null;
  return createClient(supaCfg.url, serviceKey, {
    auth: { persistSession: false, autoRefreshToken: false },
  });
}

function isMissingErpTableError(err: unknown): boolean {
  if (!err || typeof err !== 'object') return false;
  const obj = err as { code?: unknown; message?: unknown; details?: unknown };
  const code = typeof obj.code === 'string' ? obj.code : '';
  const msg = `${typeof obj.message === 'string' ? obj.message : ''} ${
    typeof obj.details === 'string' ? obj.details : ''
  }`.toLowerCase();
  return (
    code === '42P01' ||
    code === 'PGRST205' ||
    (msg.includes('erp_daily_snapshots') &&
      (msg.includes('does not exist') || msg.includes('schema cache')))
  );
}

function sanitizeActionItems(raw: unknown): ErpActionItem[] {
  if (!Array.isArray(raw)) return [];
  const out: ErpActionItem[] = [];
  for (const entry of raw.slice(0, 20)) {
    if (!entry || typeof entry !== 'object') continue;
    const obj = entry as Record<string, unknown>;
    const title = typeof obj.title === 'string' ? obj.title.trim().slice(0, 140) : '';
    if (!title) continue;
    const priority = VALID_PRIORITIES.has(obj.priority as ErpActionPriority)
      ? (obj.priority as ErpActionPriority)
      : 'Medium';
    const category = VALID_CATEGORIES.has(obj.category as ErpActionCategory)
      ? (obj.category as ErpActionCategory)
      : 'Blocker';
    out.push({
      priority,
      category,
      project: typeof obj.project === 'string' ? obj.project.trim().slice(0, 100) : 'General',
      title,
      detail: typeof obj.detail === 'string' ? obj.detail.trim().slice(0, 260) : '',
      owner: typeof obj.owner === 'string' ? obj.owner.trim().slice(0, 80) : '',
    });
  }
  const rank: Record<ErpActionPriority, number> = {
    Critical: 0,
    High: 1,
    Medium: 2,
    Low: 3,
  };
  return out.sort((a, b) => rank[a.priority] - rank[b.priority]);
}

/**
 * Deterministic fallback summary & action list used if Gemini keys are temporarily
 * unavailable (e.g., 503 overload spike) so the live ERP snapshot is still saved.
 */
export function buildFallbackErpInsights(
  digest: ErpCompactDigest,
  aiErrorReason?: string
): { summary_markdown: string; action_items: ErpActionItem[] } {
  const m = digest.metrics;
  const actionItems: ErpActionItem[] = [];

  for (const rec of digest.awaitingPmRecords.slice(0, 6)) {
    actionItems.push({
      priority: rec.awaitingPm ? 'High' : 'Medium',
      category: 'Approval',
      project: rec.project || 'General',
      title: `${rec.reference || 'Record'} awaiting review`,
      detail: rec.approvalReason || rec.lineSummary || `Status: ${rec.status}`,
      owner: rec.requestedBy || 'PM',
    });
  }

  for (const rep of digest.reports.filter((r) => Boolean(r.problems)).slice(0, 4)) {
    actionItems.push({
      priority: 'High',
      category: 'Blocker',
      project: rep.project || 'General',
      title: `Site problem reported (${rep.date || digest.snapshotDate})`,
      detail: rep.problems,
      owner: 'Site Engineer',
    });
  }

  for (const item of digest.lowStockMaterials.slice(0, 4)) {
    actionItems.push({
      priority: item.total <= 0 ? 'Critical' : 'High',
      category: 'Stock',
      project: item.affectedSites[0] || 'Multiple Sites',
      title: `Low stock: ${item.name}`,
      detail: `${item.total} ${item.unit} remaining (minimum ${item.minimum} ${item.unit}).`,
      owner: 'Procurement / Store',
    });
  }

  for (const v of digest.pendingVerifications.slice(0, 3)) {
    actionItems.push({
      priority: 'Medium',
      category: 'Verification',
      project: v.project || 'General',
      title: `Pending verification: ${v.summary || 'Item'}`,
      detail: `Submitted by ${v.createdByName || 'team'} on ${v.date || 'recent date'}.`,
      owner: v.createdByName || 'PM',
    });
  }

  for (const l of digest.pendingLeaves.slice(0, 2)) {
    actionItems.push({
      priority: 'Low',
      category: 'Leave',
      project: 'Team',
      title: `Leave request: ${l.name || 'Staff'} (${l.days}d)`,
      detail: `${l.from} to ${l.to}${l.reason ? ` — ${l.reason}` : ''}`,
      owner: 'PM',
    });
  }

  const summaryLines = [
    '### Executive Daily Summary',
    `- **${m.activeProjects}** active projects tracked on **${digest.snapshotDate}** with **${m.todayReportsCount}** daily reports filed today.`,
    `- **${m.awaitingPmCount}** records awaiting PM approval/review, **${m.unreadNotificationsCount}** unread notifications, and **${digest.sentBackWeeklyReports.length}** sent-back weekly reports.`,
    ...(aiErrorReason
      ? [`- _Note: AI narrative skipped temporarily (${aiErrorReason}); showing live ERP summary._`]
      : []),
    '',
    '### Urgent Blockers & Approvals',
    digest.awaitingPmRecords.length > 0
      ? `- Top pending approvals: ${digest.awaitingPmRecords
          .slice(0, 3)
          .map((r) => `**${r.reference || r.project || 'Record'}** (${r.project || 'General'})`)
          .join(', ')}.`
      : '- No records currently awaiting PM approval.',
    digest.reports.some((r) => Boolean(r.problems))
      ? `- Reports with site problems: ${digest.reports.filter((r) => Boolean(r.problems)).length} flagged.`
      : '- No site problems flagged in recent reports.',
    '',
    '### Stock, Leave & Verification Alerts',
    `- **${m.lowStockCount}** materials at or below minimum stock; **${m.transfersWaiting}** stock transfers waiting.`,
    `- **${m.pendingVerificationsCount}** pending verifications and **${m.pendingLeaveCount}** pending leave requests.`,
  ];

  return {
    summary_markdown: summaryLines.join('\n'),
    action_items: actionItems.slice(0, 15),
  };
}

function authorizeBearerSecret(
  authHeader: string,
  expectedSecrets: string[]
): boolean {
  if (!authHeader.toLowerCase().startsWith('bearer ')) return false;
  const token = authHeader.slice(7).trim();
  if (!token) return false;
  return expectedSecrets.some((secret) => secret && timingSafeMatch(token, secret));
}

export async function handleErpSyncRequest(params: {
  headers: Record<string, string | string[] | undefined>;
  clientIp?: string;
}): Promise<AiHandlerResult> {
  const { headers, clientIp = 'unknown' } = params;
  const authHeader = getHeaderValue(headers, 'authorization');
  const erpSyncSecret = (process.env.ERP_SYNC_SECRET || '').trim();
  const cronSecret = (process.env.CRON_SECRET || '').trim();

  let authorizedBySecret = authorizeBearerSecret(authHeader, [
    erpSyncSecret,
    cronSecret,
  ]);
  if (!authorizedBySecret) {
    const caller = await verifyAiCaller(headers, clientIp);
    if (!caller.ok) {
      return {
        status: caller.status ?? 401,
        headers: { 'Cache-Control': 'no-store' },
        body: { error: caller.error ?? 'Authentication required.' },
      };
    }
    const rate = checkRateLimit(
      `erp-sync:${caller.rateKey ?? clientIp}`,
      Date.now(),
      6,
      60_000
    );
    if (!rate.allowed) {
      return {
        status: 429,
        headers: {
          'Cache-Control': 'no-store',
          'Retry-After': String(rate.retryAfterSec),
        },
        body: {
          error: `Please wait ${rate.retryAfterSec}s before running another ERP sync.`,
        },
      };
    }
  }

  const erpConfig = getErpConfigFromEnv();
  if (!erpConfig) {
    return {
      status: 503,
      headers: { 'Cache-Control': 'no-store' },
      body: {
        error:
          'Jadan ERP credentials are not configured. Set ERP_USER and ERP_PASS (and optionally ERP_URL) on the server.',
      },
    };
  }

  const sb = createServiceSupabaseClient();
  if (!sb) {
    return {
      status: 503,
      headers: { 'Cache-Control': 'no-store' },
      body: {
        error:
          'Supabase service role is not configured. Set SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY.',
      },
    };
  }

  const syncDeadline = Date.now() + ERP_SYNC_TOTAL_TIMEOUT_MS;

  // Steps A & B: Strictly read-only Sanctum login + parallel GETs
  let rawPayloads;
  try {
    rawPayloads = await fetchJadanErpRawPayloads(erpConfig);
  } catch (err) {
    const status =
      typeof err === 'object' &&
      err !== null &&
      'status' in err &&
      typeof (err as { status?: unknown }).status === 'number'
        ? (err as { status: number }).status
        : 502;
    return {
      status,
      headers: { 'Cache-Control': 'no-store' },
      body: {
        error:
          err instanceof Error
            ? redactPotentialApiKeys(err.message)
            : 'Unable to fetch data from Jadan ERP.',
      },
    };
  }

  // Step C: Build compact digest before calling Gemini
  const digest = buildCompactErpDigest(rawPayloads);

  // Step D: Call existing Gemini key rotation / timeout helper
  const fallback = buildFallbackErpInsights(digest);
  let summaryMarkdown = fallback.summary_markdown;
  let actionItems: ErpActionItem[] = fallback.action_items;
  let aiWarning: string | undefined;
  let modelUsed: string | undefined;
  let primaryModel: string | undefined;
  let fallbackUsed = false;

  const apiKeys = parseGeminiApiKeys();
  const remainingForAi = syncDeadline - Date.now();

  if (apiKeys.length === 0) {
    aiWarning = 'GEMINI_API_KEY is not configured; saved deterministic ERP summary.';
    const fb = buildFallbackErpInsights(digest, aiWarning);
    summaryMarkdown = fb.summary_markdown;
    actionItems = fb.action_items;
  } else if (remainingForAi < MIN_RETRY_BUDGET_MS + 1_000) {
    aiWarning = 'ERP fetch consumed most of the time budget; saved deterministic ERP summary.';
    const fb = buildFallbackErpInsights(digest, aiWarning);
    summaryMarkdown = fb.summary_markdown;
    actionItems = fb.action_items;
  } else {
    try {
      const [{ settings: appSettings }, keyState] = await Promise.all([
        loadServerAppSettings(sb),
        getWorkingAiKeyStateFromDb(sb, apiKeys.length),
      ]);
      const model = resolveCostEfficientModel(appSettings.model || process.env.AI_MODEL);
      primaryModel = model;
      const promptInput = [
        `SNAPSHOT_DATE: ${digest.snapshotDate}`,
        `COMPACT_ERP_DIGEST_JSON:\n${JSON.stringify(digest)}`,
      ].join('\n\n');

      const {
        result: interaction,
        modelUsed: resolvedModelUsed,
        primaryModel: resolvedPrimary,
        fallbackUsed: didFallback,
      } = await executeWithModelFallback({
        primaryModel: model,
        keys: apiKeys,
        dbActiveIndex: keyState.activeIndex,
        dbCooldowns: keyState.cooldowns,
        onWorkingIndexChange: (newIdx, cooldowns) =>
          persistWorkingAiKeyIndexNonBlocking(sb, newIdx, apiKeys.length, cooldowns),
        onCooldownChange: (cooldowns, curIdx) =>
          persistWorkingAiKeyIndexNonBlocking(sb, curIdx, apiKeys.length, cooldowns),
        totalTimeoutMs: Math.max(MIN_RETRY_BUDGET_MS + 1_000, syncDeadline - Date.now() - 2_000),
        label: 'erp-sync',
        run: (ai, signal, meta) => {
          const generationConfig = getGenerationConfigForModel(meta.model);
          return ai.interactions.create(
            {
              model: meta.model,
              input: promptInput,
              system_instruction: ERP_SYSTEM_INSTRUCTION,
              ...(generationConfig ? { generation_config: generationConfig } : {}),
              response_format: {
                type: 'text',
                mime_type: 'application/json',
                schema: ERP_INSIGHTS_JSON_SCHEMA as unknown as Record<string, unknown>,
              },
              store: false,
            },
            buildGeminiInteractionRequestOptions(signal, meta.attemptTimeoutMs)
          );
        },
      });
      modelUsed = resolvedModelUsed;
      primaryModel = resolvedPrimary;
      fallbackUsed = didFallback;

      const rawText = interaction.output_text?.trim();
      if (rawText) {
        const parsed = JSON.parse(rawText) as Record<string, unknown>;
        if (typeof parsed.summary_markdown === 'string' && parsed.summary_markdown.trim()) {
          summaryMarkdown = parsed.summary_markdown.trim().slice(0, 8_000);
        }
        const sanitizedItems = sanitizeActionItems(parsed.action_items);
        if (sanitizedItems.length > 0) {
          actionItems = sanitizedItems;
        }
      } else {
        aiWarning = 'Gemini returned an empty response; saved deterministic ERP summary.';
      }
    } catch (err) {
      aiWarning =
        err instanceof GeminiKeyPoolExhaustedError
          ? err.message
          : err instanceof Error
            ? redactPotentialApiKeys(err.message).slice(0, 220)
            : 'AI summary temporarily unavailable.';
      const fb = buildFallbackErpInsights(digest, aiWarning);
      summaryMarkdown = fb.summary_markdown;
      actionItems = fb.action_items;
    }
  }

  // Step E: Persist snapshot into Supabase `erp_daily_snapshots`
  const controller = new AbortController();
  const dbTimer = setTimeout(() => controller.abort(), ERP_DB_QUERY_TIMEOUT_MS);
  try {
    const insertRes = await sb
      .from('erp_daily_snapshots')
      .insert({
        snapshot_date: digest.snapshotDate,
        summary_markdown: summaryMarkdown,
        metrics: digest.metrics,
        action_items: actionItems,
        raw_digest: digest,
      })
      .select('id, snapshot_date, created_at, summary_markdown, metrics, action_items, raw_digest')
      .abortSignal(controller.signal)
      .single();

    if (insertRes.error) {
      if (isMissingErpTableError(insertRes.error)) {
        return {
          status: 503,
          headers: { 'Cache-Control': 'no-store' },
          body: {
            error:
              'Table erp_daily_snapshots is missing. Run supabase/migrations/erp_insights.sql in Supabase SQL Editor first.',
            schemaReady: false,
          },
        };
      }
      return {
        status: 502,
        headers: { 'Cache-Control': 'no-store' },
        body: {
          error: 'Failed to save ERP snapshot into Supabase.',
        },
      };
    }

    return {
      status: 200,
      headers: { 'Cache-Control': 'no-store' },
      body: {
        schemaReady: true,
        snapshot: insertRes.data,
        ...(modelUsed ? { modelUsed, primaryModel, fallbackUsed } : {}),
        ...(aiWarning ? { aiWarning } : {}),
        ...(digest.warnings.length > 0 ? { erpWarnings: digest.warnings } : {}),
      },
    };
  } catch (err) {
    const isAbort = err instanceof Error && err.name === 'AbortError';
    return {
      status: isAbort ? 504 : 502,
      headers: { 'Cache-Control': 'no-store' },
      body: {
        error: isAbort
          ? 'Timed out while saving ERP snapshot to Supabase.'
          : 'Failed to persist ERP snapshot.',
      },
    };
  } finally {
    clearTimeout(dbTimer);
  }
}

export async function handleErpLatestRequest(params: {
  headers: Record<string, string | string[] | undefined>;
  clientIp?: string;
}): Promise<AiHandlerResult> {
  const { headers, clientIp = 'unknown' } = params;
  const caller = await verifyAiCaller(headers, clientIp);
  if (!caller.ok) {
    return {
      status: caller.status ?? 401,
      headers: { 'Cache-Control': 'no-store' },
      body: { error: caller.error ?? 'Authentication required.' },
    };
  }

  const sb = createServiceSupabaseClient();
  const erpConfigured = isErpConfigured();
  if (!sb) {
    return {
      status: 503,
      headers: { 'Cache-Control': 'no-store' },
      body: {
        error:
          'Supabase server credentials are missing. Set SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY.',
        erpConfigured,
      },
    };
  }

  const sevenDaysAgo = new Date(Date.now() - 7 * 24 * 60 * 60 * 1000).toISOString();
  const controller = new AbortController();
  const dbTimer = setTimeout(() => controller.abort(), ERP_DB_QUERY_TIMEOUT_MS);
  try {
    const [latestRes, historyRes] = await Promise.all([
      sb
        .from('erp_daily_snapshots')
        .select('id, snapshot_date, created_at, summary_markdown, metrics, action_items, raw_digest')
        .order('created_at', { ascending: false })
        .abortSignal(controller.signal)
        .limit(1),
      sb
        .from('erp_daily_snapshots')
        .select('id, snapshot_date, created_at, summary_markdown, metrics, action_items, raw_digest')
        .gte('created_at', sevenDaysAgo)
        .order('created_at', { ascending: false })
        .abortSignal(controller.signal)
        .limit(20),
    ]);

    if (latestRes.error) {
      if (isMissingErpTableError(latestRes.error)) {
        return {
          status: 200,
          headers: { 'Cache-Control': 'no-store' },
          body: {
            schemaReady: false,
            erpConfigured,
            latest: null,
            history: [],
          },
        };
      }
      return {
        status: 502,
        headers: { 'Cache-Control': 'no-store' },
        body: {
          error: 'Failed to load latest ERP snapshot.',
          erpConfigured,
        },
      };
    }

    const latest = Array.isArray(latestRes.data) && latestRes.data[0] ? latestRes.data[0] : null;
    const history = Array.isArray(historyRes.data) ? historyRes.data : [];

    return {
      status: 200,
      headers: { 'Cache-Control': 'no-store' },
      body: {
        schemaReady: true,
        erpConfigured,
        latest,
        history,
      },
    };
  } catch (err) {
    const isAbort = err instanceof Error && err.name === 'AbortError';
    return {
      status: isAbort ? 504 : 502,
      headers: { 'Cache-Control': 'no-store' },
      body: {
        error: isAbort
          ? 'Timed out reading ERP snapshots from Supabase.'
          : 'Unable to fetch ERP snapshots right now.',
        erpConfigured,
      },
    };
  } finally {
    clearTimeout(dbTimer);
  }
}
