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
import { SETTINGS_DEDUPE_KEY } from './app-settings.ts';
import {
  buildCompactErpDigest,
  fetchJadanErpRawPayloads,
  getErpConfigFromEnv,
  isErpConfigured,
  type ErpCompactDigest,
  type ErpCrossCheckFinding,
  type ErpDigestLastSiteReport,
  type ErpEngineerDirective,
  type ErpPmBriefing,
  type ErpPmCrossCheckSummary,
  type ErpProcurementItem,
  type ErpProcurementList,
  type ErpRedFlag,
  type ErpRedFlagCategory,
  type ErpRedFlagSeverity,
  type ErpSimonBrief,
  type ErpSitePlan,
  type ErpSuggestedActionType,
} from './jadan-erp.ts';
import { CURING_RULES, HOLD_POINTS, JCG_SPECS } from './jcg-standards.ts';
import { loadServerAppSettings } from './settings-server.ts';
import {
  getGenerationConfigForModel,
  resolveCostEfficientModel,
} from './whatsapp-batch.ts';

export type {
  ErpCompactDigest,
  ErpCrossCheckFinding,
  ErpDigestLastSiteReport,
  ErpEngineerDirective,
  ErpPmBriefing,
  ErpPmCrossCheckSummary,
  ErpProcurementItem,
  ErpProcurementList,
  ErpRedFlag,
  ErpRedFlagCategory,
  ErpRedFlagSeverity,
  ErpSimonBrief,
  ErpSitePlan,
  ErpSuggestedActionType,
};

export const ERP_SYNC_TOTAL_TIMEOUT_MS = 52_000;
const ERP_DB_QUERY_TIMEOUT_MS = 4_000;
const ERP_CROSS_CHECK_TIMEOUT_MS = 3_000;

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

export interface PmSiteRef {
  id: string;
  name: string;
  engineer_name: string;
}

export interface PmCrossCheckContext {
  sites: PmSiteRef[];
  openBlockers: Array<{
    id: string;
    site: string;
    category: string;
    title: string;
    assignedTo: string;
    dueDate: string | null;
    status: string;
  }>;
  activeCuringTimers: Array<{
    site: string;
    elementType: string;
    elementLabel: string;
    castDate: string;
    deshutterDays: number;
    curingDays: number;
  }>;
  recentWhatsappMessages: Array<{
    at: string;
    sender: string;
    group: string;
    site: string;
    summary: string;
  }>;
  summary: ErpPmCrossCheckSummary;
}

const VALID_BLOCKER_CATEGORIES = new Set<NonNullable<ErpRedFlag['blockerCategory']>>([
  'Drawing',
  'Material',
  'Machine',
  'Safety',
  'Client',
  'Neighbor',
  'General',
]);

const VALID_ELEMENT_TYPES = new Set<NonNullable<ErpRedFlag['suggestedElementType']>>([
  'Slab',
  'Staircase',
  'Column/Beam',
  'Wall/Plaster',
  'Beam-Wall Joint',
]);

const VALID_RED_FLAG_CATEGORIES = new Set<ErpRedFlagCategory>([
  'Missing Report',
  'Material Risk',
  'Quality / Curing',
  'Slow Progress / Manpower',
  'WhatsApp–ERP Mismatch',
]);

const VALID_SUGGESTED_ACTION_TYPES = new Set<ErpSuggestedActionType>([
  'blocker',
  'timer',
  'note',
  'none',
]);

const VALID_CROSS_CHECK_TYPES = new Set<ErpCrossCheckFinding['type']>([
  'Mismatch',
  'Confirmed',
  'Gap',
]);

const ERP_INSIGHTS_JSON_SCHEMA = {
  type: 'object',
  additionalProperties: false,
  required: [
    'summary_markdown',
    'action_items',
    'red_flags',
    'site_plans',
    'engineer_directives',
    'simon_brief',
    'procurement_list',
    'cross_check_findings',
  ],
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
    red_flags: {
      type: 'array',
      items: {
        type: 'object',
        additionalProperties: false,
        required: [
          'severity',
          'category',
          'project',
          'siteId',
          'engineer',
          'title',
          'evidence',
          'assumption',
          'suggestedActionType',
          'suggestedTitle',
        ],
        properties: {
          severity: {
            type: 'string',
            enum: ['Critical', 'High', 'Medium', 'Low'],
          },
          category: {
            type: 'string',
            enum: [
              'Missing Report',
              'Material Risk',
              'Quality / Curing',
              'Slow Progress / Manpower',
              'WhatsApp–ERP Mismatch',
            ],
          },
          project: { type: 'string' },
          siteId: { type: 'string' },
          engineer: { type: 'string' },
          title: { type: 'string' },
          evidence: { type: 'string' },
          assumption: { type: 'string' },
          suggestedActionType: {
            type: 'string',
            enum: ['blocker', 'timer', 'note', 'none'],
          },
          suggestedTitle: { type: 'string' },
          blockerCategory: {
            type: 'string',
            enum: ['Drawing', 'Material', 'Machine', 'Safety', 'Client', 'Neighbor', 'General'],
          },
          suggestedElementType: {
            type: 'string',
            enum: ['Slab', 'Staircase', 'Column/Beam', 'Wall/Plaster', 'Beam-Wall Joint'],
          },
          suggestedElementLabel: { type: 'string' },
          suggestedCastDate: { type: 'string' },
        },
      },
    },
    site_plans: {
      type: 'array',
      items: {
        type: 'object',
        additionalProperties: false,
        required: [
          'project',
          'siteId',
          'engineer',
          'lastReportDate',
          'stageSummary',
          'matchedSopCodes',
          'actionPlan',
          'engineerDirective',
          'nextChecks',
          'suggestedActionType',
          'suggestedTitle',
        ],
        properties: {
          project: { type: 'string' },
          siteId: { type: 'string' },
          engineer: { type: 'string' },
          lastReportDate: { type: 'string' },
          stageSummary: { type: 'string' },
          matchedSopCodes: { type: 'array', items: { type: 'string' } },
          actionPlan: { type: 'array', items: { type: 'string' } },
          engineerDirective: { type: 'string' },
          nextChecks: { type: 'array', items: { type: 'string' } },
          suggestedActionType: {
            type: 'string',
            enum: ['blocker', 'timer', 'note', 'none'],
          },
          suggestedTitle: { type: 'string' },
          blockerCategory: {
            type: 'string',
            enum: ['Drawing', 'Material', 'Machine', 'Safety', 'Client', 'Neighbor', 'General'],
          },
          suggestedElementType: {
            type: 'string',
            enum: ['Slab', 'Staircase', 'Column/Beam', 'Wall/Plaster', 'Beam-Wall Joint'],
          },
          suggestedElementLabel: { type: 'string' },
          suggestedCastDate: { type: 'string' },
        },
      },
    },
    engineer_directives: {
      type: 'array',
      items: {
        type: 'object',
        additionalProperties: false,
        required: [
          'engineer',
          'sites',
          'missingReports',
          'priorities',
          'watchOuts',
          'sopRefs',
          'sopPlan',
          'whatsappMessage',
        ],
        properties: {
          engineer: { type: 'string' },
          sites: { type: 'array', items: { type: 'string' } },
          missingReports: { type: 'array', items: { type: 'string' } },
          priorities: { type: 'array', items: { type: 'string' } },
          watchOuts: { type: 'array', items: { type: 'string' } },
          sopRefs: { type: 'array', items: { type: 'string' } },
          sopPlan: { type: 'array', items: { type: 'string' } },
          whatsappMessage: { type: 'string' },
        },
      },
    },
    simon_brief: {
      type: 'object',
      additionalProperties: false,
      required: ['headline', 'bullets', 'approvalsNeeded', 'escalations', 'copyText'],
      properties: {
        headline: { type: 'string' },
        bullets: { type: 'array', items: { type: 'string' } },
        approvalsNeeded: { type: 'array', items: { type: 'string' } },
        escalations: { type: 'array', items: { type: 'string' } },
        copyText: { type: 'string' },
      },
    },
    procurement_list: {
      type: 'object',
      additionalProperties: false,
      required: ['urgentItems', 'waitingTransfersNote', 'copyText'],
      properties: {
        urgentItems: {
          type: 'array',
          items: {
            type: 'object',
            additionalProperties: false,
            required: ['item', 'project', 'reason', 'urgency'],
            properties: {
              item: { type: 'string' },
              project: { type: 'string' },
              reason: { type: 'string' },
              urgency: { type: 'string', enum: ['Critical', 'High', 'Medium'] },
            },
          },
        },
        waitingTransfersNote: { type: 'string' },
        copyText: { type: 'string' },
      },
    },
    cross_check_findings: {
      type: 'array',
      items: {
        type: 'object',
        additionalProperties: false,
        required: ['type', 'project', 'detail'],
        properties: {
          type: { type: 'string', enum: ['Mismatch', 'Confirmed', 'Gap'] },
          project: { type: 'string' },
          detail: { type: 'string' },
        },
      },
    },
  },
} as const;

function buildJcgSopReferenceText(): string {
  const hpLines = HOLD_POINTS.map(
    (hp) => `${hp.code} ${hp.title} (${hp.timing}): ${hp.items.slice(0, 5).map((i) => i.label).join('; ')}`
  );
  const curingLines = Object.values(CURING_RULES).map(
    (c) => `${c.elementType}: deshutter ${c.deshutterDays}d, cure ${c.curingDays}d${c.pondingDays ? `, ponding ${c.pondingDays}d` : ''} (${c.note})`
  );
  const ratioLines = JCG_SPECS.ratios.map((r) => `${r.item}=${r.ratio}`).join(' | ');
  const matLines = JCG_SPECS.materials.slice(0, 5).map((m) => `${m.category}: ${m.spec}`).join(' | ');
  return [
    'HOLD POINTS:',
    ...hpLines,
    'CURING & DESHUTTERING RULES:',
    ...curingLines,
    `MIX RATIOS: ${ratioLines}`,
    `KEY MATERIALS: ${matLines}`,
    'DAILY PM SOP RULES: PPE mandatory (white helmet engineers, yellow workers, safety jackets); 75%+ water tank stock & tripal protection on dhalan; fiber mesh before plaster; plumbing pressure test & terrace metal stands BEFORE waterproofing; compare delivered goods/bills vs DSR; check inter-site reuse before new purchases; clear road gitti/sand & neighbor khet.',
  ].join('\n');
}

const ERP_SYSTEM_INSTRUCTION = [
  'You are the senior operations & QA/QC analyst for JCG PM Command (Jadan Construction Group, Nepal).',
  'Analyze the read-only Jadan ERP digest (full 48h daily reports, ACTUAL `lastSiteReports` for EVERY active site even if older than 7 days, exact `missingTodayReports`, 7-day rolling trends, stock, approvals, leaves, verifications), the PM Command cross-check context (active sites with exact IDs, open blockers, active curing timers, last 48h WhatsApp messages), AND `JCG_SOP_REFERENCE` (JCG Hold Points HP-01–HP-12, curing rules, mix ratios, material grades, PPE & sequencing SOPs).',
  'Return strictly JSON matching the schema. Never invent projects, dates, numbers, stock quantities, approvals, or people not supported by the input.',
  '',
  '1) `summary_markdown`: Three short scannable sections:',
  '### Executive Daily Summary',
  '### Urgent Blockers & Approvals',
  '### Stock, Leave & Verification Alerts',
  '',
  '2) `action_items`: Up to 12 highest-impact actions (Critical first). Concise titles (<80 chars) and 1-sentence details.',
  '',
  '3) `red_flags`: Proactively infer operational risks across up to 12 highest-value flags using categories:',
  '- "Missing Report": active sites in `missingTodayReports` (note exact `daysSinceLastReport`).',
  '- "Material Risk": low stock vs `requirementItems` or high consumption without delivery.',
  '- "Quality / Curing": concrete pours (*dhalan*), plaster, shuttering/farma, slab/beam curing checks, or a pour mentioned in reports/WhatsApp with NO active curing timer.',
  '- "Slow Progress / Manpower": repeated delays, idle manpower, zero-work days, or recurring problems across `sevenDayTrends`.',
  '- "WhatsApp–ERP Mismatch": conflicting facts between WhatsApp and ERP.',
  'Set `siteId` to exact matching `id` from `PM_COMMAND_SITES` (or "" if no match). Set `suggestedActionType` to "timer" if a new *dhalan*/pour needs a curing timer (include `suggestedElementType`, `suggestedElementLabel`, `suggestedCastDate` YYYY-MM-DD), "blocker" for actionable site impediments (include `blockerCategory`), "note" for follow-up observations, or "none".',
  '',
  '4) `site_plans`: Produce one concrete, SOP-grounded plan per active site listed in `LAST_SITE_REPORTS_JSON` (up to 20 sites, prioritize sites with issues or stale reports first). Based on each site\'s last daily report (`workItems`, `manpowerNote`, `receivedSummary`, `consumedSummary`, `requirementItems`, `problems`), identify its current stage (`stageSummary`), list exact matching codes in `matchedSopCodes` (e.g. "HP-06", "CURING-SLAB", "RATIO-1:2:3", "HP-07", "HP-08", "HP-09", "PPE"), write a crisp 2-4 step ordered `actionPlan` anchored to JCG SOPs, a direct 1-2 sentence `engineerDirective` (English with clear Nepali site terms like dhalan, mistri, saria, gitti, baluwa, farma, pani halne/curing, jodai, masala), and 1-3 specific `nextChecks` to inspect/verify. Provide `siteId`, `suggestedActionType`, `suggestedTitle`, and optional `blockerCategory` or curing fields for 1-tap conversion.',
  '',
  '5) `engineer_directives`: One grouped card per active site engineer (e.g., Prabin R., Rojal, Basu, Milan, or exact engineer names from ERP). Include their assigned `sites`, any `missingReports`, 2-5 crisp `priorities`, key `watchOuts`, relevant `sopRefs` (e.g. ["HP-06", "CURING-SLAB"]), an ordered 2-4 step `sopPlan` coordinating their sites today based on each site\'s last report & JCG SOPs, and a copy-ready `whatsappMessage` written in **practical English with clear Nepali site terms where natural**. Keep WhatsApp messages short, direct, respectful, and paste-ready.',
  '',
  '6) `simon_brief`: Concise CEO update for Simon (`headline`, 3-5 `bullets`, `approvalsNeeded`, `escalations`, and clean copy-ready `copyText`).',
  '',
  '7) `procurement_list`: Actionable list for Procurement/Store combining `lowStockMaterials`, `requirementItems`, and `transfersWaiting` (`urgentItems` up to 10, `waitingTransfersNote`, and copy-ready `copyText`).',
  '',
  '8) `cross_check_findings`: Up to 6 brief catches comparing ERP vs PM Command (WhatsApp, open blockers, curing timers).',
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

function normalizeNameForMatch(name: string): string {
  return name.toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
}

export function matchProjectToSiteId(projectName: string, sites: PmSiteRef[]): string {
  const target = normalizeNameForMatch(projectName);
  if (!target || sites.length === 0) return '';

  // 1. Exact normalized match
  for (const s of sites) {
    if (normalizeNameForMatch(s.name) === target) return s.id;
  }

  // 2. Unique substring match (e.g., "Kaushaltar" inside "Kaushaltar Residence")
  const matches: PmSiteRef[] = [];
  for (const s of sites) {
    const sNorm = normalizeNameForMatch(s.name);
    if (sNorm.length < 4) continue;
    if (target.includes(sNorm) || (target.length >= 4 && sNorm.includes(target))) {
      matches.push(s);
    }
  }
  return matches.length === 1 ? matches[0].id : '';
}

export async function loadPmCrossCheckContext(
  sb: SupabaseClient
): Promise<PmCrossCheckContext> {
  const since48hISO = new Date(Date.now() - 48 * 60 * 60 * 1000).toISOString();
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), ERP_CROSS_CHECK_TIMEOUT_MS);

  try {
    const [sitesRes, blockersRes, timersRes, waRes] = await Promise.all([
      sb
        .from('sites')
        .select('id, name, engineer_name')
        .eq('is_active', true)
        .abortSignal(controller.signal)
        .limit(30),
      sb
        .from('blockers')
        .select('id, site_id, category, title, assigned_to, due_date, status')
        .in('status', ['Open', 'In Progress'])
        .abortSignal(controller.signal)
        .limit(40),
      sb
        .from('site_curing_timers')
        .select('id, site_id, element_type, element_label, cast_or_start_date, deshutter_days, curing_days')
        .eq('completed', false)
        .abortSignal(controller.signal)
        .limit(30),
      sb
        .from('whatsapp_inbox')
        .select('sender, group_name, message_text, received_at, status, ai_site_name, ai_summary')
        .neq('dedupe_key', SETTINGS_DEDUPE_KEY)
        .gte('received_at', since48hISO)
        .in('status', ['Pending', 'Processed', 'Applied'])
        .order('received_at', { ascending: false })
        .abortSignal(controller.signal)
        .limit(35),
    ]);

    const warnings: string[] = [];
    if (sitesRes.error) warnings.push('sites');
    if (blockersRes.error) warnings.push('blockers');
    if (timersRes.error) warnings.push('curing_timers');
    if (waRes.error) warnings.push('whatsapp_inbox');

    const sites = ((sitesRes.data ?? []) as PmSiteRef[]).map((s) => ({
      id: String(s.id),
      name: String(s.name),
      engineer_name: String(s.engineer_name || ''),
    }));
    const siteNameById = new Map(sites.map((s) => [s.id, s.name]));

    const openBlockers = (
      (blockersRes.data ?? []) as Array<{
        id: string;
        site_id: string;
        category: string;
        title: string;
        assigned_to: string;
        due_date: string | null;
        status: string;
      }>
    ).map((b) => ({
      id: String(b.id),
      site: siteNameById.get(b.site_id) || b.site_id,
      category: String(b.category || 'General'),
      title: String(b.title || '').slice(0, 120),
      assignedTo: String(b.assigned_to || ''),
      dueDate: b.due_date || null,
      status: String(b.status || 'Open'),
    }));

    const activeCuringTimers = (
      (timersRes.data ?? []) as Array<{
        site_id: string;
        element_type: string;
        element_label: string;
        cast_or_start_date: string;
        deshutter_days: number;
        curing_days: number;
      }>
    ).map((t) => ({
      site: siteNameById.get(t.site_id) || t.site_id,
      elementType: String(t.element_type || ''),
      elementLabel: String(t.element_label || '').slice(0, 80),
      castDate: String(t.cast_or_start_date || ''),
      deshutterDays: Number(t.deshutter_days || 0),
      curingDays: Number(t.curing_days || 0),
    }));

    const recentWhatsappMessages = (
      (waRes.data ?? []) as Array<{
        sender: string;
        group_name: string | null;
        message_text: string;
        received_at: string;
        ai_site_name: string | null;
        ai_summary: string | null;
      }>
    ).map((w) => ({
      at: String(w.received_at || '').slice(0, 16),
      sender: String(w.sender || '').slice(0, 40),
      group: String(w.group_name || '').slice(0, 40),
      site: String(w.ai_site_name || '').slice(0, 60),
      summary: String(w.ai_summary || w.message_text || '').replace(/\s+/g, ' ').trim().slice(0, 180),
    }));

    return {
      sites,
      openBlockers,
      activeCuringTimers,
      recentWhatsappMessages,
      summary: {
        sitesCount: sites.length,
        openBlockersCount: openBlockers.length,
        activeTimersCount: activeCuringTimers.length,
        whatsappMessagesCount: recentWhatsappMessages.length,
        ...(warnings.length > 0
          ? { warning: `Cross-check partial (${warnings.join(', ')})` }
          : {}),
      },
    };
  } catch (err) {
    const isAbort = err instanceof Error && err.name === 'AbortError';
    return {
      sites: [],
      openBlockers: [],
      activeCuringTimers: [],
      recentWhatsappMessages: [],
      summary: {
        sitesCount: 0,
        openBlockersCount: 0,
        activeTimersCount: 0,
        whatsappMessagesCount: 0,
        warning: isAbort
          ? 'PM cross-check timed out (3s); proceeded with ERP data only.'
          : 'PM cross-check unavailable; proceeded with ERP data only.',
      },
    };
  } finally {
    clearTimeout(timer);
  }
}

function sanitizeStringArray(raw: unknown, maxItems: number, maxLen: number): string[] {
  if (!Array.isArray(raw)) return [];
  return raw
    .filter((v): v is string => typeof v === 'string' && v.trim().length > 0)
    .map((v) => v.trim().slice(0, maxLen))
    .slice(0, maxItems);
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

function sanitizeRedFlags(
  raw: unknown,
  digest: ErpCompactDigest,
  pmSites: PmSiteRef[]
): ErpRedFlag[] {
  if (!Array.isArray(raw)) return [];
  const validSiteIds = new Set(pmSites.map((s) => s.id));
  const out: ErpRedFlag[] = [];

  for (let i = 0; i < Math.min(raw.length, 16); i++) {
    const entry = raw[i];
    if (!entry || typeof entry !== 'object') continue;
    const obj = entry as Record<string, unknown>;
    const title = typeof obj.title === 'string' ? obj.title.trim().slice(0, 140) : '';
    if (!title) continue;

    const project =
      typeof obj.project === 'string' ? obj.project.trim().slice(0, 100) : 'General';
    const rawSiteId = typeof obj.siteId === 'string' ? obj.siteId.trim() : '';
    const siteId =
      rawSiteId && validSiteIds.has(rawSiteId)
        ? rawSiteId
        : matchProjectToSiteId(project, pmSites);

    const severity = VALID_PRIORITIES.has(obj.severity as ErpRedFlagSeverity)
      ? (obj.severity as ErpRedFlagSeverity)
      : 'Medium';
    const category = VALID_RED_FLAG_CATEGORIES.has(obj.category as ErpRedFlagCategory)
      ? (obj.category as ErpRedFlagCategory)
      : 'Slow Progress / Manpower';
    const suggestedActionType = VALID_SUGGESTED_ACTION_TYPES.has(
      obj.suggestedActionType as ErpSuggestedActionType
    )
      ? (obj.suggestedActionType as ErpSuggestedActionType)
      : 'note';

    const blockerCategory = VALID_BLOCKER_CATEGORIES.has(
      obj.blockerCategory as NonNullable<ErpRedFlag['blockerCategory']>
    )
      ? (obj.blockerCategory as NonNullable<ErpRedFlag['blockerCategory']>)
      : undefined;

    const suggestedElementType = VALID_ELEMENT_TYPES.has(
      obj.suggestedElementType as NonNullable<ErpRedFlag['suggestedElementType']>
    )
      ? (obj.suggestedElementType as NonNullable<ErpRedFlag['suggestedElementType']>)
      : undefined;

    const suggestedCastDate =
      typeof obj.suggestedCastDate === 'string' &&
      /^\d{4}-\d{2}-\d{2}$/.test(obj.suggestedCastDate.trim())
        ? obj.suggestedCastDate.trim()
        : digest.snapshotDate;

    out.push({
      id: `rf-${i}-${normalizeNameForMatch(project || 'gen').slice(0, 16) || 'x'}`,
      severity,
      category,
      project,
      siteId,
      engineer: typeof obj.engineer === 'string' ? obj.engineer.trim().slice(0, 60) : '',
      title,
      evidence: typeof obj.evidence === 'string' ? obj.evidence.trim().slice(0, 260) : '',
      assumption: typeof obj.assumption === 'string' ? obj.assumption.trim().slice(0, 260) : '',
      suggestedActionType,
      suggestedTitle:
        typeof obj.suggestedTitle === 'string' && obj.suggestedTitle.trim()
          ? obj.suggestedTitle.trim().slice(0, 120)
          : title,
      ...(blockerCategory ? { blockerCategory } : {}),
      ...(suggestedElementType ? { suggestedElementType } : {}),
      ...(typeof obj.suggestedElementLabel === 'string' && obj.suggestedElementLabel.trim()
        ? { suggestedElementLabel: obj.suggestedElementLabel.trim().slice(0, 80) }
        : {}),
      ...(suggestedActionType === 'timer' ? { suggestedCastDate } : {}),
    });
  }

  const rank: Record<ErpRedFlagSeverity, number> = {
    Critical: 0,
    High: 1,
    Medium: 2,
    Low: 3,
  };
  return out.sort((a, b) => rank[a.severity] - rank[b.severity]);
}

function sanitizeSitePlans(
  raw: unknown,
  digest: ErpCompactDigest,
  pmSites: PmSiteRef[]
): ErpSitePlan[] {
  if (!Array.isArray(raw)) return [];
  const validSiteIds = new Set(pmSites.map((s) => s.id));
  const lastReportByProject = new Map(
    (digest.lastSiteReports ?? []).map((r) => [normalizeNameForMatch(r.project), r])
  );
  const out: ErpSitePlan[] = [];

  for (let i = 0; i < Math.min(raw.length, 25); i++) {
    const entry = raw[i];
    if (!entry || typeof entry !== 'object') continue;
    const obj = entry as Record<string, unknown>;
    const project = typeof obj.project === 'string' ? obj.project.trim().slice(0, 100) : '';
    if (!project) continue;

    const matchedLast = lastReportByProject.get(normalizeNameForMatch(project));
    const rawSiteId = typeof obj.siteId === 'string' ? obj.siteId.trim() : '';
    const siteId =
      rawSiteId && validSiteIds.has(rawSiteId)
        ? rawSiteId
        : matchProjectToSiteId(project, pmSites);

    const suggestedActionType = VALID_SUGGESTED_ACTION_TYPES.has(
      obj.suggestedActionType as ErpSuggestedActionType
    )
      ? (obj.suggestedActionType as ErpSuggestedActionType)
      : 'note';

    const blockerCategory = VALID_BLOCKER_CATEGORIES.has(
      obj.blockerCategory as NonNullable<ErpSitePlan['blockerCategory']>
    )
      ? (obj.blockerCategory as NonNullable<ErpSitePlan['blockerCategory']>)
      : undefined;

    const suggestedElementType = VALID_ELEMENT_TYPES.has(
      obj.suggestedElementType as NonNullable<ErpSitePlan['suggestedElementType']>
    )
      ? (obj.suggestedElementType as NonNullable<ErpSitePlan['suggestedElementType']>)
      : undefined;

    const suggestedCastDate =
      typeof obj.suggestedCastDate === 'string' &&
      /^\d{4}-\d{2}-\d{2}$/.test(obj.suggestedCastDate.trim())
        ? obj.suggestedCastDate.trim()
        : matchedLast?.lastReportDate || digest.snapshotDate;

    const actionPlan = sanitizeStringArray(obj.actionPlan, 5, 220);
    const engineerDirective =
      typeof obj.engineerDirective === 'string'
        ? obj.engineerDirective.trim().slice(0, 320)
        : '';

    if (actionPlan.length === 0 && !engineerDirective) continue;

    out.push({
      id: `sp-${i}-${normalizeNameForMatch(project).slice(0, 16) || 'x'}`,
      project,
      siteId,
      engineer:
        (typeof obj.engineer === 'string' && obj.engineer.trim().slice(0, 60)) ||
        matchedLast?.engineer ||
        '',
      lastReportDate:
        (typeof obj.lastReportDate === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(obj.lastReportDate.trim())
          ? obj.lastReportDate.trim()
          : matchedLast?.lastReportDate) || digest.snapshotDate,
      daysSinceLastReport: matchedLast?.daysSinceLastReport ?? null,
      stageSummary:
        typeof obj.stageSummary === 'string'
          ? obj.stageSummary.trim().slice(0, 140)
          : '',
      matchedSopCodes: sanitizeStringArray(obj.matchedSopCodes, 6, 32),
      actionPlan,
      engineerDirective,
      nextChecks: sanitizeStringArray(obj.nextChecks, 4, 180),
      suggestedActionType,
      suggestedTitle:
        typeof obj.suggestedTitle === 'string' && obj.suggestedTitle.trim()
          ? obj.suggestedTitle.trim().slice(0, 120)
          : engineerDirective.slice(0, 110) || `SOP check: ${project}`,
      ...(blockerCategory ? { blockerCategory } : {}),
      ...(suggestedElementType ? { suggestedElementType } : {}),
      ...(typeof obj.suggestedElementLabel === 'string' && obj.suggestedElementLabel.trim()
        ? { suggestedElementLabel: obj.suggestedElementLabel.trim().slice(0, 80) }
        : {}),
      ...(suggestedActionType === 'timer' ? { suggestedCastDate } : {}),
    });
  }
  return out;
}

function sanitizeEngineerDirectives(raw: unknown): ErpEngineerDirective[] {
  if (!Array.isArray(raw)) return [];
  const out: ErpEngineerDirective[] = [];
  for (const entry of raw.slice(0, 10)) {
    if (!entry || typeof entry !== 'object') continue;
    const obj = entry as Record<string, unknown>;
    const engineer = typeof obj.engineer === 'string' ? obj.engineer.trim().slice(0, 60) : '';
    if (!engineer) continue;
    const whatsappMessage =
      typeof obj.whatsappMessage === 'string' ? obj.whatsappMessage.trim().slice(0, 1800) : '';
    const sopRefs = sanitizeStringArray(obj.sopRefs, 8, 32);
    const sopPlan = sanitizeStringArray(obj.sopPlan, 6, 220);
    out.push({
      engineer,
      sites: sanitizeStringArray(obj.sites, 10, 60),
      missingReports: sanitizeStringArray(obj.missingReports, 10, 80),
      priorities: sanitizeStringArray(obj.priorities, 8, 220),
      watchOuts: sanitizeStringArray(obj.watchOuts, 6, 220),
      ...(sopRefs.length > 0 ? { sopRefs } : {}),
      ...(sopPlan.length > 0 ? { sopPlan } : {}),
      whatsappMessage,
    });
  }
  return out;
}

function sanitizeSimonBrief(raw: unknown, fallback: ErpSimonBrief): ErpSimonBrief {
  if (!raw || typeof raw !== 'object') return fallback;
  const obj = raw as Record<string, unknown>;
  const headline =
    typeof obj.headline === 'string' && obj.headline.trim()
      ? obj.headline.trim().slice(0, 220)
      : fallback.headline;
  const bullets = sanitizeStringArray(obj.bullets, 8, 240);
  const approvalsNeeded = sanitizeStringArray(obj.approvalsNeeded, 8, 200);
  const escalations = sanitizeStringArray(obj.escalations, 8, 200);
  const copyText =
    typeof obj.copyText === 'string' && obj.copyText.trim()
      ? obj.copyText.trim().slice(0, 2000)
      : fallback.copyText;
  return {
    headline,
    bullets: bullets.length > 0 ? bullets : fallback.bullets,
    approvalsNeeded,
    escalations,
    copyText,
  };
}

function sanitizeProcurementList(
  raw: unknown,
  fallback: ErpProcurementList
): ErpProcurementList {
  if (!raw || typeof raw !== 'object') return fallback;
  const obj = raw as Record<string, unknown>;
  const urgentItems: ErpProcurementItem[] = [];
  if (Array.isArray(obj.urgentItems)) {
    for (const row of obj.urgentItems.slice(0, 15)) {
      if (!row || typeof row !== 'object') continue;
      const r = row as Record<string, unknown>;
      const item = typeof r.item === 'string' ? r.item.trim().slice(0, 100) : '';
      if (!item) continue;
      const urgency =
        r.urgency === 'Critical' || r.urgency === 'High' || r.urgency === 'Medium'
          ? r.urgency
          : 'Medium';
      urgentItems.push({
        item,
        project: typeof r.project === 'string' ? r.project.trim().slice(0, 80) : 'Multiple Sites',
        reason: typeof r.reason === 'string' ? r.reason.trim().slice(0, 200) : '',
        urgency,
      });
    }
  }
  const waitingTransfersNote =
    typeof obj.waitingTransfersNote === 'string'
      ? obj.waitingTransfersNote.trim().slice(0, 260)
      : fallback.waitingTransfersNote;
  const copyText =
    typeof obj.copyText === 'string' && obj.copyText.trim()
      ? obj.copyText.trim().slice(0, 2000)
      : fallback.copyText;

  return {
    urgentItems: urgentItems.length > 0 ? urgentItems : fallback.urgentItems,
    waitingTransfersNote,
    copyText,
  };
}

function sanitizeCrossCheckFindings(raw: unknown): ErpCrossCheckFinding[] {
  if (!Array.isArray(raw)) return [];
  const out: ErpCrossCheckFinding[] = [];
  for (const entry of raw.slice(0, 10)) {
    if (!entry || typeof entry !== 'object') continue;
    const obj = entry as Record<string, unknown>;
    const detail = typeof obj.detail === 'string' ? obj.detail.trim().slice(0, 260) : '';
    if (!detail) continue;
    const type = VALID_CROSS_CHECK_TYPES.has(obj.type as ErpCrossCheckFinding['type'])
      ? (obj.type as ErpCrossCheckFinding['type'])
      : 'Gap';
    out.push({
      type,
      project: typeof obj.project === 'string' ? obj.project.trim().slice(0, 80) : 'General',
      detail,
    });
  }
  return out;
}

export function sanitizePmBriefing(
  parsed: Record<string, unknown>,
  digest: ErpCompactDigest,
  fallbackBriefing: ErpPmBriefing,
  pmSites: PmSiteRef[] = []
): ErpPmBriefing {
  const redFlags = sanitizeRedFlags(parsed.red_flags, digest, pmSites);
  const engineerDirectives = sanitizeEngineerDirectives(parsed.engineer_directives);
  const simonBrief = sanitizeSimonBrief(parsed.simon_brief, fallbackBriefing.simonBrief);
  const procurementList = sanitizeProcurementList(
    parsed.procurement_list,
    fallbackBriefing.procurementList
  );
  const crossCheckFindings = sanitizeCrossCheckFindings(parsed.cross_check_findings);
  const sitePlans = sanitizeSitePlans(parsed.site_plans, digest, pmSites);

  return {
    redFlags: redFlags.length > 0 ? redFlags : fallbackBriefing.redFlags,
    sitePlans: sitePlans.length > 0 ? sitePlans : fallbackBriefing.sitePlans,
    engineerDirectives:
      engineerDirectives.length > 0
        ? engineerDirectives
        : fallbackBriefing.engineerDirectives,
    simonBrief,
    procurementList,
    crossCheckFindings,
  };
}

function inferSopGuidanceFromReport(
  rep: ErpDigestLastSiteReport,
  digest: ErpCompactDigest,
  pmSites: PmSiteRef[]
): ErpSitePlan {
  const text = `${rep.workItems.join(' ')} ${rep.problems} ${rep.requirementItems.join(' ')} ${rep.decisions}`.toLowerCase();
  const codes: string[] = [];
  const plan: string[] = [];
  const checks: string[] = [];
  let stage = rep.workItems[0] || 'Routine site activity';
  let suggestedActionType: ErpSuggestedActionType = 'note';
  let suggestedTitle = `Follow up ${rep.project} (${rep.lastReportDate})`;
  let blockerCategory: ErpSitePlan['blockerCategory'];
  let suggestedElementType: ErpSitePlan['suggestedElementType'];
  let suggestedElementLabel: string | undefined;

  if (/\b(slab|roof|roofing|dhalan|conduit|fan box|formwork|shuttering)\b/.test(text)) {
    codes.push('HP-06', 'CURING-SLAB', 'RATIO-1:2:3');
    stage = 'Slab / shuttering / dhalan stage';
    plan.push('Verify slab/beam rebar spacing, crank, laps, cover blocks & electrical conduits before dhalan (HP-06).');
    plan.push('Check OPC cement (Shivam/United 43G), 1:2:3 mix ratio, calibrated bucket, mixer & vibrator.');
    plan.push('Track slab curing timer: 3d water ponding + 21d curing/de-shutter.');
    checks.push('PPE helmets/jackets & tripal protection on neighbor property');
    checks.push('75%+ water tank stock confirmed');
    if (/\b(dhalan|cast|casting|pour|pouring)\b/.test(text)) {
      suggestedActionType = 'timer';
      suggestedElementType = 'Slab';
      suggestedElementLabel = `${rep.project} Slab`;
      suggestedTitle = `Start slab curing timer (${rep.lastReportDate})`;
    }
  } else if (/\b(footing|excavat\w*|pcc|soling|foundation|layout|setback)\b/.test(text)) {
    codes.push(/\b(footing|rebar)\b/.test(text) ? 'HP-03' : 'HP-01/HP-02', 'RATIO-1:2:3');
    stage = 'Layout / excavation / footing stage';
    plan.push('Confirm ROW, setbacks, diagonal & benchmark level against approved naksha (HP-01/HP-02).');
    plan.push('Verify loose soil removed, dewatering done, cover blocks placed & 1:2:3 mix ratio before PCC/footing.');
    checks.push('Overall excavation/footing photo captured');
  } else if (/\b(tie beam|dpc|column|beam)\b/.test(text)) {
    codes.push(/\b(dpc|upper)\b/.test(text) ? 'HP-05' : 'HP-04', 'CURING-COL');
    stage = 'Column / tie beam / DPC stage';
    plan.push('Check shuttering plumb/tightness, cover blocks & rebar size before concreting (HP-04/HP-05).');
    plan.push('De-shutter column/tie beam after 24 hrs and cure 10 days with gunny bag.');
    checks.push('1:2:3 mix ratio & before/after photos');
    suggestedActionType = 'timer';
    suggestedElementType = 'Column/Beam';
    suggestedElementLabel = `${rep.project} Column/Beam`;
    suggestedTitle = `Column/Beam curing timer (${rep.lastReportDate})`;
  } else if (/\b(plumb\w*|pressure test|pipe|pipes|cpvc|drain\w*)\b/.test(text)) {
    codes.push('HP-08');
    stage = 'Plumbing / pressure test stage';
    plan.push('Run plumbing pressure test for leaks & check drainage slope before waterproofing (HP-08).');
    plan.push('Ensure terrace metal stair/tank/cloth stands are installed BEFORE waterproofing.');
    checks.push('Log pressure test date & photos');
  } else if (/\b(waterproof\w*|membrane|ponding|bathroom|terrace)\b/.test(text)) {
    codes.push('HP-09');
    stage = 'Waterproofing stage';
    plan.push('Verify 400 GSM membrane coverage (bath: full floor + 3 ft wall; terrace: 1 ft wall + 1 ft edge).');
    plan.push('Complete ponding test & sign off before tiling (HP-09).');
    checks.push('Terrace door level cross-verified');
  } else if (/\b(brick|bricks|wall|walls|jodai|masonry|plaster\w*|chaukosh)\b/.test(text)) {
    codes.push('HP-07', 'CURING-WALL');
    stage = 'Masonry / plaster stage';
    plan.push('Verify brick soaking, chaukosh alignment, plumb/line/level & mortar ratio (9"=1:5, 4"=1:4) (HP-07).');
    plan.push('Apply fiber mesh before plaster & cure walls/plaster minimum 7 days.');
    plan.push('Wait 10 days after wall curing before beam-wall joint packing.');
    checks.push('PPC cement (Rajdhani/Huaxin 33G) & double-washed sand');
  } else if (/\b(tile|tiles|tiling|granite|marble|floor\w*|epoxy|door|doors|window|windows|paint\w*|handover|snag)\b/.test(text)) {
    codes.push(/\b(door|doors|window|windows|upvc)\b/.test(text) ? 'HP-11' : /\b(tile|tiles|tiling|granite|floor\w*)\b/.test(text) ? 'HP-10' : 'HP-12');
    stage = 'Finishing / handover stage';
    plan.push('Complete stage QC check (tile hollow test/epoxy grout, door primer coat before install, or snag list).');
    checks.push('Surface protection & client walkthrough update');
  } else {
    codes.push('SOP-DAILY', 'ERP-DSR');
    plan.push(`Verify aajako kaam, mistri/labor count & morning site photos for ${rep.project}.`);
    plan.push('Cross-check material receipts/bills vs DSR & check inter-site reuse before new purchases.');
    checks.push('PPE compliance & housekeeping');
  }

  if (rep.problems) {
    suggestedActionType = 'blocker';
    suggestedTitle = rep.problems.slice(0, 110);
    blockerCategory = /cement|steel|rebar|sand|baluwa|gitti|brick|stock|material/.test(text)
      ? 'Material'
      : /drawing|design|map|naksha/.test(text)
        ? 'Drawing'
        : 'General';
    plan.unshift(`Resolve reported issue first: ${rep.problems.slice(0, 120)}`);
  } else if (rep.daysSinceLastReport !== null && rep.daysSinceLastReport >= 1) {
    plan.unshift(`Submit missing ${digest.snapshotDate} DSR (last filed ${rep.lastReportDate}, ${rep.daysSinceLastReport}d ago).`);
  }

  const directive = `${rep.project} (${stage}): follow ${codes.join('/')} — ${plan[0]} Confirm pani halne/curing, mistri count & tomorrow's material order before 4 PM.`;

  return {
    id: `sp-fb-${normalizeNameForMatch(rep.project).slice(0, 16) || 'x'}`,
    project: rep.project,
    siteId: matchProjectToSiteId(rep.project, pmSites),
    engineer: rep.engineer,
    lastReportDate: rep.lastReportDate,
    daysSinceLastReport: rep.daysSinceLastReport,
    stageSummary: stage,
    matchedSopCodes: codes.slice(0, 5),
    actionPlan: plan.slice(0, 4),
    engineerDirective: directive.slice(0, 320),
    nextChecks: checks.slice(0, 3),
    suggestedActionType,
    suggestedTitle,
    ...(blockerCategory ? { blockerCategory } : {}),
    ...(suggestedElementType ? { suggestedElementType } : {}),
    ...(suggestedElementLabel ? { suggestedElementLabel } : {}),
    ...(suggestedActionType === 'timer' ? { suggestedCastDate: rep.lastReportDate } : {}),
  };
}

/**
 * Deterministic fallback summary, action items & structured PM briefing used if
 * Gemini keys are temporarily unavailable (e.g., 503 overload spike) so the live
 * ERP snapshot is still actionable.
 */
export function buildFallbackErpInsights(
  digest: ErpCompactDigest,
  aiErrorReason?: string,
  pmSites: PmSiteRef[] = []
): {
  summary_markdown: string;
  action_items: ErpActionItem[];
  pmBriefing: ErpPmBriefing;
} {
  const m = digest.metrics;
  const actionItems: ErpActionItem[] = [];
  const redFlags: ErpRedFlag[] = [];
  const missingToday = digest.missingTodayReports ?? [];

  for (const miss of missingToday.slice(0, 8)) {
    const gapText =
      miss.daysSinceLastReport === null
        ? 'No report found in ERP history.'
        : `${miss.daysSinceLastReport}d since last report (${miss.lastReportDate}).`;
    redFlags.push({
      id: `rf-miss-${normalizeNameForMatch(miss.project).slice(0, 16)}`,
      severity:
        miss.daysSinceLastReport === null || miss.daysSinceLastReport >= 2
          ? 'High'
          : 'Medium',
      category: 'Missing Report',
      project: miss.project,
      siteId: matchProjectToSiteId(miss.project, pmSites),
      engineer: miss.engineer || 'Unassigned',
      title: `Missing daily report: ${miss.project}`,
      evidence: `${miss.project}${miss.engineer ? ` (${miss.engineer})` : ''} has not submitted ${digest.snapshotDate} DSR. ${gapText}`,
      assumption: 'Progress, manpower, and site risks are unverified today.',
      suggestedActionType: 'note',
      suggestedTitle: `Follow up missing DSR for ${miss.project} (${digest.snapshotDate})`,
    });
  }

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
    redFlags.push({
      id: `rf-prob-${normalizeNameForMatch(rep.project || 'site').slice(0, 16)}`,
      severity: 'High',
      category: /curing|dhalan|concrete|crack|seepage|quality|slump|cube|plaster/i.test(
        rep.problems
      )
        ? 'Quality / Curing'
        : 'Slow Progress / Manpower',
      project: rep.project || 'General',
      siteId: matchProjectToSiteId(rep.project || '', pmSites),
      engineer: '',
      title: `Reported issue: ${rep.problems.slice(0, 68)}`,
      evidence: `DSR ${rep.date || digest.snapshotDate}: ${rep.problems}`,
      assumption: 'Needs PM verification today to prevent schedule slippage.',
      suggestedActionType: 'blocker',
      suggestedTitle: rep.problems.slice(0, 110),
      blockerCategory: /cement|steel|rebar|sand|aggregate|stock|material|pipe|brick/i.test(
        rep.problems
      )
        ? 'Material'
        : /drawing|design|map/i.test(rep.problems)
          ? 'Drawing'
          : 'General',
    });
  }

  const procurementUrgent: ErpProcurementItem[] = [];
  for (const item of digest.lowStockMaterials.slice(0, 6)) {
    const project = item.affectedSites[0] || 'Multiple Sites';
    const urgency: ErpProcurementItem['urgency'] =
      item.total <= 0 ? 'Critical' : 'High';
    actionItems.push({
      priority: urgency,
      category: 'Stock',
      project,
      title: `Low stock: ${item.name}`,
      detail: `${item.total} ${item.unit} remaining (minimum ${item.minimum} ${item.unit}).`,
      owner: 'Procurement / Store',
    });
    procurementUrgent.push({
      item: item.name,
      project,
      reason: `${item.total} ${item.unit} left vs min ${item.minimum} ${item.unit}`,
      urgency,
    });
    if (redFlags.length < 14) {
      redFlags.push({
        id: `rf-stk-${normalizeNameForMatch(item.name).slice(0, 14)}`,
        severity: urgency,
        category: 'Material Risk',
        project,
        siteId: matchProjectToSiteId(project, pmSites),
        engineer: '',
        title: `Low stock: ${item.name} (${item.total}/${item.minimum} ${item.unit})`,
        evidence: `${item.total} ${item.unit} available across ${item.siteCount} site(s), minimum threshold is ${item.minimum} ${item.unit}.`,
        assumption: 'Work stoppage risk if requirements arrive before replenishment.',
        suggestedActionType: 'blocker',
        suggestedTitle: `Order ${item.name} (low stock: ${item.total} ${item.unit})`,
        blockerCategory: 'Material',
      });
    }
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

  // Group per-engineer fallback directives with WhatsApp messages (English + Nepali site terms)
  const engMap = new Map<
    string,
    { sites: Set<string>; missing: Set<string>; priorities: string[]; watchOuts: string[] }
  >();
  const ensureEng = (name: string) => {
    const key = name.trim() || 'Unassigned';
    let bucket = engMap.get(key);
    if (!bucket) {
      bucket = { sites: new Set(), missing: new Set(), priorities: [], watchOuts: [] };
      engMap.set(key, bucket);
    }
    return bucket;
  };

  for (const p of digest.activeProjects) {
    if (!p.engineer) continue;
    ensureEng(p.engineer).sites.add(p.name);
  }
  for (const miss of missingToday) {
    if (!miss.engineer) continue;
    const b = ensureEng(miss.engineer);
    b.sites.add(miss.project);
    b.missing.add(miss.project);
    b.priorities.push(`Submit ${digest.snapshotDate} DSR for ${miss.project} with aajako kaam & manpower.`);
  }
  for (const rep of digest.reports) {
    const proj = digest.activeProjects.find(
      (p) => normalizeNameForMatch(p.name) === normalizeNameForMatch(rep.project)
    );
    if (!proj?.engineer) continue;
    const b = ensureEng(proj.engineer);
    if (rep.problems) {
      b.priorities.push(`${rep.project}: resolve "${rep.problems.slice(0, 80)}".`);
    }
    if (rep.requirementItems && rep.requirementItems.length > 0) {
      b.watchOuts.push(`${rep.project} requirements: ${rep.requirementItems.slice(0, 3).join(', ')}.`);
    }
  }

  const sitePlans: ErpSitePlan[] = (digest.lastSiteReports ?? [])
    .slice(0, 20)
    .map((rep) => inferSopGuidanceFromReport(rep, digest, pmSites));

  const engineerDirectives: ErpEngineerDirective[] = Array.from(engMap.entries()).map(
    ([engineer, data]) => {
      const siteList = Array.from(data.sites);
      const missingList = Array.from(data.missing);
      const engSitePlans = sitePlans.filter(
        (sp) => normalizeNameForMatch(sp.engineer) === normalizeNameForMatch(engineer)
      );
      const sopRefs = Array.from(
        new Set(engSitePlans.flatMap((sp) => sp.matchedSopCodes))
      ).slice(0, 6);
      const sopPlan = engSitePlans
        .map((sp) => `${sp.project} [${sp.matchedSopCodes.join('/')}]: ${sp.actionPlan[0] || sp.engineerDirective}`)
        .slice(0, 4);
      const priorities =
        data.priorities.length > 0
          ? data.priorities.slice(0, 5)
          : [`Confirm morning photos, mistri/labor count, and pani halne/curing status for all sites.`];
      const watchOuts = data.watchOuts.slice(0, 4);

      const waLines = [
        `Good morning ${engineer} ji — JCG SOP plan (${digest.snapshotDate}):`,
        ...(missingList.length > 0
          ? [`• Submit today's ERP DSR urgently for: ${missingList.join(', ')}.`]
          : []),
        ...sopPlan.slice(0, 3).map((line) => `• ${line}`),
        ...priorities
          .filter((p) => !p.includes('Submit '))
          .slice(0, 2)
          .map((p) => `• ${p}`),
        `• Verify PPE, pani halne/curing, farma/shuttering safety, and confirm tomorrow's saria/cement/baluwa/gitti stock before 4 PM.`,
      ];

      return {
        engineer,
        sites: siteList,
        missingReports: missingList,
        priorities,
        watchOuts,
        ...(sopRefs.length > 0 ? { sopRefs } : {}),
        ...(sopPlan.length > 0 ? { sopPlan } : {}),
        whatsappMessage: waLines.join('\n'),
      };
    }
  );

  const simonBullets = [
    `${m.activeProjects} active projects tracked · ${m.todayReportsCount} DSR filed today · ${missingToday.length} missing.`,
    `${m.awaitingPmCount} approvals/records awaiting PM review · ${m.lowStockCount} low-stock items · ${m.transfersWaiting} transfers waiting.`,
    ...(digest.reports.some((r) => Boolean(r.problems))
      ? [
          `Site issues flagged: ${digest.reports
            .filter((r) => Boolean(r.problems))
            .slice(0, 3)
            .map((r) => r.project)
            .join(', ')}.`,
        ]
      : ['No critical site issues reported in the latest DSRs.']),
  ];
  const simonApprovals = digest.awaitingPmRecords
    .slice(0, 4)
    .map((r) => `${r.reference || 'Record'} (${r.project || 'General'}): ${r.approvalReason || r.status}`);
  const simonEscalations = redFlags
    .filter((f) => f.severity === 'Critical' || f.severity === 'High')
    .slice(0, 4)
    .map((f) => `${f.project}: ${f.title}`);

  const simonBrief: ErpSimonBrief = {
    headline: `JCG Daily Brief (${digest.snapshotDate}) — ${m.todayReportsCount}/${m.activeProjects} DSRs filed`,
    bullets: simonBullets,
    approvalsNeeded: simonApprovals,
    escalations: simonEscalations,
    copyText: [
      `JCG Daily Update — ${digest.snapshotDate}`,
      ...simonBullets.map((b) => `- ${b}`),
      ...(simonApprovals.length > 0 ? ['Approvals pending:', ...simonApprovals.map((a) => `- ${a}`)] : []),
      ...(simonEscalations.length > 0 ? ['Attention:', ...simonEscalations.map((e) => `- ${e}`)] : []),
    ].join('\n'),
  };

  const waitingTransfersNote =
    m.transfersWaiting > 0
      ? `${m.transfersWaiting} inter-site stock transfer(s) waiting confirmation.`
      : 'No inter-site transfers waiting.';

  const procurementList: ErpProcurementList = {
    urgentItems: procurementUrgent,
    waitingTransfersNote,
    copyText: [
      `JCG Procurement / Store Follow-up — ${digest.snapshotDate}`,
      ...(procurementUrgent.length > 0
        ? procurementUrgent.map((i) => `- [${i.urgency}] ${i.item} (${i.project}): ${i.reason}`)
        : ['- No materials currently below minimum threshold.']),
      `- ${waitingTransfersNote}`,
    ].join('\n'),
  };

  const summaryLines = [
    '### Executive Daily Summary',
    `- **${m.activeProjects}** active projects tracked on **${digest.snapshotDate}** with **${m.todayReportsCount}** daily reports filed today (**${missingToday.length}** missing).`,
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
    pmBriefing: {
      redFlags: redFlags.slice(0, 14),
      sitePlans,
      engineerDirectives,
      simonBrief,
      procurementList,
      crossCheckFindings: [],
    },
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

  const authorizedBySecret = authorizeBearerSecret(authHeader, [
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

  // Steps A & B: Parallel strictly read-only ERP fetch + fast PM Command cross-check (<=3s)
  let rawPayloads;
  let pmContext: PmCrossCheckContext;
  try {
    [rawPayloads, pmContext] = await Promise.all([
      fetchJadanErpRawPayloads(erpConfig),
      loadPmCrossCheckContext(sb),
    ]);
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

  // Step C: Build compact 7-day digest + deterministic missing reports before calling Gemini
  const digest = buildCompactErpDigest(rawPayloads);
  digest.pmCrossCheck = pmContext.summary;

  // Step D: Call existing Gemini key rotation / timeout + auto-fallback helper
  const fallback = buildFallbackErpInsights(digest, undefined, pmContext.sites);
  let summaryMarkdown = fallback.summary_markdown;
  let actionItems: ErpActionItem[] = fallback.action_items;
  let pmBriefing: ErpPmBriefing = fallback.pmBriefing;
  let aiWarning: string | undefined;
  let modelUsed: string | undefined;
  let primaryModel: string | undefined;
  let fallbackUsed = false;

  const apiKeys = parseGeminiApiKeys();
  const remainingForAi = syncDeadline - Date.now();

  if (apiKeys.length === 0) {
    aiWarning = 'GEMINI_API_KEY is not configured; saved deterministic ERP summary.';
    const fb = buildFallbackErpInsights(digest, aiWarning, pmContext.sites);
    summaryMarkdown = fb.summary_markdown;
    actionItems = fb.action_items;
    pmBriefing = fb.pmBriefing;
  } else if (remainingForAi < MIN_RETRY_BUDGET_MS + 1_000) {
    aiWarning = 'ERP fetch consumed most of the time budget; saved deterministic ERP summary.';
    const fb = buildFallbackErpInsights(digest, aiWarning, pmContext.sites);
    summaryMarkdown = fb.summary_markdown;
    actionItems = fb.action_items;
    pmBriefing = fb.pmBriefing;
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
        `LAST_SITE_REPORTS_JSON:\n${JSON.stringify(digest.lastSiteReports ?? [])}`,
        `JCG_SOP_REFERENCE:\n${buildJcgSopReferenceText()}`,
        `PM_COMMAND_SITES_JSON:\n${JSON.stringify(pmContext.sites)}`,
        `PM_OPEN_BLOCKERS_JSON:\n${JSON.stringify(pmContext.openBlockers)}`,
        `PM_ACTIVE_CURING_TIMERS_JSON:\n${JSON.stringify(pmContext.activeCuringTimers)}`,
        `PM_RECENT_WHATSAPP_48H_JSON:\n${JSON.stringify(pmContext.recentWhatsappMessages)}`,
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
        pmBriefing = sanitizePmBriefing(parsed, digest, fallback.pmBriefing, pmContext.sites);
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
      const fb = buildFallbackErpInsights(digest, aiWarning, pmContext.sites);
      summaryMarkdown = fb.summary_markdown;
      actionItems = fb.action_items;
      pmBriefing = fb.pmBriefing;
    }
  }

  // Persist structured PM briefing directly inside raw_digest (zero SQL migration)
  const rawDigestToStore: ErpCompactDigest = {
    ...digest,
    pmBriefing,
  };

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
        raw_digest: rawDigestToStore,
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
        ...(pmContext.summary.warning ? { crossCheckWarning: pmContext.summary.warning } : {}),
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
