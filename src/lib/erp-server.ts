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
import { buildTomorrowEngineerPlan } from './dispatch-planner.ts';
import {
  buildCompactErpDigest,
  fetchJadanErpRawPayloads,
  getErpConfigFromEnv,
  isErpConfigured,
  type ErpAppointmentPin,
  type ErpCompactDigest,
  type ErpCrossCheckFinding,
  type ErpDigestLastSiteReport,
  type ErpDigestProject,
  type ErpDispatchPriority,
  type ErpDispatchSlot,
  type ErpEngineerDirective,
  type ErpEngineerDispatch,
  type ErpManpowerBreakdown,
  type ErpPinSource,
  type ErpPmBriefing,
  type ErpPmCrossCheckSummary,
  type ErpProcurementItem,
  type ErpProcurementList,
  type ErpRedFlag,
  type ErpRedFlagCategory,
  type ErpRedFlagSeverity,
  type ErpReportDiagnostics,
  type ErpSimonBrief,
  type ErpSiteAnalysis,
  type ErpSiteAnalysisChecklistItem,
  type ErpSiteAnalysisWatchOut,
  type ErpSiteConcreteDetected,
  type ErpSiteMaterialCheck,
  type ErpSitePlan,
  type ErpSiteReportEntry,
  type ErpSiteSuggestedAction,
  type ErpSuggestedActionType,
} from './jadan-erp.ts';
import {
  buildAllErpSnapshotRagChunks,
  buildErpSiteRagChunk,
  trimAtWordBoundary,
} from './erp-rag.ts';
import { CURING_RULES, HOLD_POINTS, JCG_SPECS } from './jcg-standards.ts';
import { upsertKnowledgeChunks } from './rag-server.ts';
import { loadServerAppSettings } from './settings-server.ts';
import {
  getGenerationConfigForModel,
  resolveCostEfficientModel,
} from './whatsapp-batch.ts';

export type {
  ErpAppointmentPin,
  ErpCompactDigest,
  ErpCrossCheckFinding,
  ErpDigestLastSiteReport,
  ErpDispatchPriority,
  ErpDispatchSlot,
  ErpEngineerDirective,
  ErpEngineerDispatch,
  ErpManpowerBreakdown,
  ErpPinSource,
  ErpPmBriefing,
  ErpPmCrossCheckSummary,
  ErpProcurementItem,
  ErpProcurementList,
  ErpRedFlag,
  ErpRedFlagCategory,
  ErpRedFlagSeverity,
  ErpReportDiagnostics,
  ErpSimonBrief,
  ErpSiteAnalysis,
  ErpSiteAnalysisChecklistItem,
  ErpSiteAnalysisWatchOut,
  ErpSiteConcreteDetected,
  ErpSiteMaterialCheck,
  ErpSitePlan,
  ErpSiteReportEntry,
  ErpSiteSuggestedAction,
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

const VALID_DISPATCH_PRIORITIES = new Set<ErpDispatchPriority>([
  'Concrete Pour',
  'Hold Point',
  'Pinned',
  'Blocker',
  'Stale DSR',
  'Routine QC',
]);

const ERP_INSIGHTS_JSON_SCHEMA = {
  type: 'object',
  additionalProperties: false,
  required: [
    'summary_markdown',
    'action_items',
    'red_flags',
    'engineer_dispatches',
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
    engineer_dispatches: {
      type: 'array',
      items: {
        type: 'object',
        additionalProperties: false,
        required: [
          'engineer',
          'locationClusters',
          'assignedSites',
          'missingReports',
          'slots',
          'whatsappSchedule',
        ],
        properties: {
          engineer: { type: 'string' },
          locationClusters: { type: 'array', items: { type: 'string' } },
          assignedSites: { type: 'array', items: { type: 'string' } },
          missingReports: { type: 'array', items: { type: 'string' } },
          slots: {
            type: 'array',
            items: {
              type: 'object',
              additionalProperties: false,
              required: [
                'startTime',
                'endTime',
                'project',
                'siteId',
                'location',
                'visitReason',
                'priorityTag',
                'sourceReportDate',
                'isUsingStaleReport',
                'isTodayDsrMissing',
                'sopCodes',
                'dutyChecklist',
                'considerations',
                'isPinned',
              ],
              properties: {
                startTime: { type: 'string' },
                endTime: { type: 'string' },
                project: { type: 'string' },
                siteId: { type: 'string' },
                location: { type: 'string' },
                visitReason: { type: 'string' },
                priorityTag: {
                  type: 'string',
                  enum: ['Concrete Pour', 'Hold Point', 'Pinned', 'Blocker', 'Stale DSR', 'Routine QC'],
                },
                sourceReportDate: { type: 'string' },
                isUsingStaleReport: { type: 'boolean' },
                isTodayDsrMissing: { type: 'boolean' },
                sopCodes: { type: 'array', items: { type: 'string' } },
                dutyChecklist: { type: 'array', items: { type: 'string' } },
                considerations: { type: 'array', items: { type: 'string' } },
                isPinned: { type: 'boolean' },
              },
            },
          },
          whatsappSchedule: { type: 'string' },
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
  'You are the senior operations dispatcher & QA/QC chief for JCG PM Command (Jadan Construction Group, Nepal).',
  'Your user is the Project Manager (PM), whose PRIMARY job is to manage, route, schedule, and direct ALL site engineers across ALL active sites (14-15+) for TODAY.',
  'Read ALL inputs: `ACTIVE_PROJECTS_BY_ENGINEER_JSON`, `LAST_SITE_REPORTS_JSON` (each site\'s actual latest saved report, even if from an earlier day), `PINNED_APPOINTMENTS_JSON` (locked times from ERP, WhatsApp, and manual PM pins), `ERP_SUMMARY_DIGEST_JSON` (approvals, stock, leaves, verifications, 7d trends), `JCG_SOP_REFERENCE`, and PM Command context (open blockers, curing timers, recent WhatsApp).',
  'Return strictly compact JSON matching the schema. Be crisp and concise—no essays—so generation completes quickly. Never invent projects, dates, numbers, stock quantities, approvals, or people not in the input.',
  '',
  'CRITICAL LATEST-REPORT RULE:',
  '- If a site\'s latest saved report is older than today (e.g., Dec 28 or Dec 30), STILL extract its stage, work, manpower, materials, and problems to schedule today\'s duties — AND set `isUsingStaleReport: true`, `isTodayDsrMissing: true`, and `sourceReportDate` to that older date.',
  '',
  '1) `engineer_dispatches` (PRIMARY — PM\'s daily routing board):',
  '- One card for EVERY engineer in `ACTIVE_PROJECTS_BY_ENGINEER_JSON` covering every active site.',
  '- Window: 09:00–17:00 NPT in 60–90 min slots (`HH:MM`, non-overlapping per engineer).',
  '- Lock `PINNED_APPOINTMENTS_JSON` at exact times first (`isPinned: true`, `priorityTag: "Pinned"`).',
  '- Group nearby sites by ERP `cluster` (leave 15–30 min travel gap when changing cluster).',
  '- Priority: 1) `Concrete Pour` (*dhalan*) & `Pinned`, 2) `Hold Point` (`HP-01`–`HP-12`), 3) `Blocker`, 4) `Stale DSR`, 5) `Routine QC`.',
  '- Per slot: crisp `visitReason` (<=12 words), `sopCodes`, 2 concise `dutyChecklist` steps, 1–2 short `considerations` (manpower/materials/neighbor/missing DSR).',
  '- `whatsappSchedule`: short copy-ready WhatsApp schedule in practical English with Nepali site terms (*dhalan*, *mistri*, *saria*, *farma*, *gitti/baluwa*, *pani halne*, *jodai*).',
  '',
  '2) `summary_markdown`: Brief 3-heading summary (### Executive Daily Summary, ### Urgent Blockers & Approvals, ### Stock, Leave & Verification Alerts).',
  '3) `action_items`: Up to 8 highest-impact actions (Critical first).',
  '4) `red_flags`: Up to 8 proactive risks (`Missing Report`, `Material Risk`, `Quality / Curing`, `Slow Progress / Manpower`, `WhatsApp–ERP Mismatch`) with valid `siteId` from `PM_COMMAND_SITES_JSON`.',
  '5) `simon_brief`: Concise CEO update (max 4 bullets, compact `copyText`).',
  '6) `procurement_list`: Urgent purchase/store list (`urgentItems` max 8, `waitingTransfersNote`, compact `copyText`).',
  '7) `cross_check_findings`: Up to 5 ERP vs PM Command catches.',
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

const SITE_NAME_ALIASES: Record<string, string> = {
  kopan: 'kapan',
  kapan: 'kapan',
  nilopool: 'nilopul',
  nilopul: 'nilopul',
  kausaltar: 'kaushaltar',
  kaushaltar: 'kaushaltar',
  salaghari: 'sallaghari',
  sallaghari: 'sallaghari',
  themi: 'thimi',
  thimi: 'thimi',
  emadol: 'imadol',
  imadol: 'imadol',
  godavari: 'godawari',
  godawari: 'godawari',
  budhanilkanth: 'budhanilkantha',
  budhanilkantha: 'budhanilkantha',
  gongabhu: 'gongabu',
  gongabu: 'gongabu',
  koteswor: 'koteshwor',
  koteshwor: 'koteshwor',
  pepsikola: 'pepsicola',
  pepsicola: 'pepsicola',
  bkt: 'bhaktapur',
  ltp: 'lalitpur',
  ktm: 'kathmandu',
};

const SITE_GENERIC_SUFFIX_RE =
  /\b(residence|house|villa|home|building|height|heights|tower|apartments?|site|project|complex|plaza|office|commercial)\b/g;

function phoneticSiteToken(raw: string): string {
  const cleaned = normalizeNameForMatch(raw)
    .replace(SITE_GENERIC_SUFFIX_RE, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  if (!cleaned) return '';
  return cleaned
    .split(' ')
    .map((tok) => {
      const aliased = SITE_NAME_ALIASES[tok] ?? tok;
      return aliased
        .replace(/oo/g, 'u')
        .replace(/ee/g, 'i')
        .replace(/aa/g, 'a')
        .replace(/ph/g, 'f')
        .replace(/sh/g, 's')
        .replace(/([bdgtkp])h/g, '$1')
        .replace(/w/g, 'v')
        .replace(/([a-z])\1+/g, '$1');
    })
    .join(' ')
    .trim();
}

function levenshteinBounded(a: string, b: string, maxDist: number): number {
  if (a === b) return 0;
  if (Math.abs(a.length - b.length) > maxDist) return maxDist + 1;
  const dp: number[] = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i++) {
    let prev = dp[0];
    dp[0] = i;
    let rowMin = dp[0];
    for (let j = 1; j <= b.length; j++) {
      const tmp = dp[j];
      const cost = a[i - 1] === b[j - 1] ? 0 : 1;
      dp[j] = Math.min(dp[j] + 1, dp[j - 1] + 1, prev + cost);
      prev = tmp;
      if (dp[j] < rowMin) rowMin = dp[j];
    }
    if (rowMin > maxDist) return maxDist + 1;
  }
  return dp[b.length];
}

export function matchProjectToSiteId(projectName: string, sites: PmSiteRef[]): string {
  const target = normalizeNameForMatch(projectName);
  if (!target || sites.length === 0) return '';

  // 1. Exact normalized match
  for (const s of sites) {
    if (normalizeNameForMatch(s.name) === target) return s.id;
  }

  // 2. Unique substring match (e.g., "Kaushaltar" inside "Kaushaltar Residence")
  const subMatches: PmSiteRef[] = [];
  for (const s of sites) {
    const sNorm = normalizeNameForMatch(s.name);
    if (sNorm.length < 4) continue;
    if (target.includes(sNorm) || (target.length >= 4 && sNorm.includes(target))) {
      subMatches.push(s);
    }
  }
  if (subMatches.length === 1) return subMatches[0].id;

  // 3. Phonetic + alias exact/substring match (e.g., "Kopan" ↔ "Kapan", "Nilopool" ↔ "Nilopul")
  const targetPhonetic = phoneticSiteToken(projectName);
  if (targetPhonetic.length >= 3) {
    const phoneticExact = sites.filter((s) => phoneticSiteToken(s.name) === targetPhonetic);
    if (phoneticExact.length === 1) return phoneticExact[0].id;

    const phoneticSub = sites.filter((s) => {
      const sp = phoneticSiteToken(s.name);
      if (sp.length < 4) return false;
      return targetPhonetic.includes(sp) || (targetPhonetic.length >= 4 && sp.includes(targetPhonetic));
    });
    if (phoneticSub.length === 1) return phoneticSub[0].id;

    // 4. Unique tight Levenshtein fallback (1 edit for 5–6 chars, 2 edits for >=7 chars)
    const fuzzyMatches: PmSiteRef[] = [];
    for (const s of sites) {
      const sp = phoneticSiteToken(s.name);
      if (sp.length < 5) continue;
      const minLen = Math.min(targetPhonetic.length, sp.length);
      const maxDist = minLen >= 7 ? 2 : minLen >= 5 ? 1 : 0;
      if (maxDist === 0) continue;
      if (levenshteinBounded(targetPhonetic, sp, maxDist) <= maxDist) {
        fuzzyMatches.push(s);
      }
    }
    if (fuzzyMatches.length === 1) return fuzzyMatches[0].id;
  }

  return '';
}

function addDaysISO(isoDate: string, days: number): string {
  const ms = Date.parse(`${isoDate}T00:00:00Z`);
  if (!Number.isFinite(ms)) return isoDate;
  return new Date(ms + days * 86_400_000).toISOString().slice(0, 10);
}

const CONCRETE_VERB_RE = /\b(dhalan|pour|pouring|casting|cast\b|concret\w*|slab cast)\b/i;

function classifyConcreteElement(text: string): {
  elementType: NonNullable<ErpSiteConcreteDetected['elementType']>;
  elementLabel: string;
  sopCodes: string[];
  deshutterDays: number;
  curingDays: number;
  pondingDays: number;
} {
  const lower = text.toLowerCase();
  const colMatch = /(\d+\s*(?:ground|first|1st|second|2nd|third|3rd|gf|ff|sf)?\s*(?:floor)?\s*(?:columns?|pillars?))/i.exec(text);

  if (/\b(stair|stairs|staircase|stairway|bharyang|waist\s*slab)\b/.test(lower)) {
    return {
      elementType: 'Staircase',
      elementLabel: 'Staircase',
      sopCodes: ['HP-06', 'CURING-STAIR', 'RATIO-1:2:3'],
      deshutterDays: CURING_RULES.Staircase.deshutterDays,
      curingDays: CURING_RULES.Staircase.curingDays,
      pondingDays: CURING_RULES.Staircase.pondingDays ?? 0,
    };
  }
  if (/\b(column|columns|pillar|pillars|starter)\b/.test(lower)) {
    return {
      elementType: 'Column/Beam',
      elementLabel: colMatch ? colMatch[1].trim() : 'Column',
      sopCodes: ['HP-04', 'CURING-COL', 'RATIO-1:2:3'],
      deshutterDays: CURING_RULES['Column/Beam'].deshutterDays,
      curingDays: CURING_RULES['Column/Beam'].curingDays,
      pondingDays: 0,
    };
  }
  if (/\b(tie\s*beam|dpc|lintel|beam|beams)\b/.test(lower)) {
    return {
      elementType: 'Column/Beam',
      elementLabel: /\bdpc\b/.test(lower) ? 'Tie Beam / DPC' : 'Beam',
      sopCodes: [/\bdpc\b/.test(lower) ? 'HP-05' : 'HP-04', 'CURING-COL', 'RATIO-1:2:3'],
      deshutterDays: CURING_RULES['Column/Beam'].deshutterDays,
      curingDays: CURING_RULES['Column/Beam'].curingDays,
      pondingDays: 0,
    };
  }
  return {
    elementType: 'Slab',
    elementLabel: /\b(slab|roof|chhat)\b/.test(lower) ? 'Slab' : 'Concrete Pour',
    sopCodes: ['HP-06', 'CURING-SLAB', 'RATIO-1:2:3'],
    deshutterDays: CURING_RULES.Slab.deshutterDays,
    curingDays: CURING_RULES.Slab.curingDays,
    pondingDays: CURING_RULES.Slab.pondingDays ?? 3,
  };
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

function parseHHMMToMinutes(val: string): number | null {
  const m = /^(\d{1,2}):(\d{2})$/.exec(val.trim());
  if (!m) return null;
  const h = Number(m[1]);
  const min = Number(m[2]);
  if (!Number.isFinite(h) || !Number.isFinite(min) || h < 0 || h > 23 || min < 0 || min > 59) {
    return null;
  }
  return h * 60 + min;
}

function formatMinutesToHHMM(totalMins: number): string {
  const clamped = Math.max(0, Math.min(23 * 60 + 59, Math.round(totalMins)));
  const h = Math.floor(clamped / 60);
  const m = clamped % 60;
  return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}`;
}

export function normalizeLocationCluster(location: string, projectName = ''): string {
  const raw = (location || '').trim();
  if (raw) {
    // Use first comma/dash/slash segment (e.g. "Kaushaltar, Bhaktapur" -> "Kaushaltar")
    const seg = raw.split(/[,/|–-]/)[0]?.trim() || raw;
    if (seg.length >= 2) return seg.slice(0, 36);
  }
  const firstWord = (projectName || '').trim().split(/\s+/)[0] || '';
  return firstWord.length >= 3 ? firstWord.slice(0, 30) : 'General';
}

export function sanitizeManualPins(raw: unknown): ErpAppointmentPin[] {
  if (!Array.isArray(raw)) return [];
  const out: ErpAppointmentPin[] = [];
  for (let i = 0; i < Math.min(raw.length, 20); i++) {
    const entry = raw[i];
    if (!entry || typeof entry !== 'object') continue;
    const obj = entry as Record<string, unknown>;
    const project = typeof obj.project === 'string' ? obj.project.trim().slice(0, 100) : '';
    const engineer = typeof obj.engineer === 'string' ? obj.engineer.trim().slice(0, 60) : '';
    if (!project || !engineer) continue;

    let startMins = parseHHMMToMinutes(typeof obj.startTime === 'string' ? obj.startTime : '');
    let endMins = parseHHMMToMinutes(typeof obj.endTime === 'string' ? obj.endTime : '');
    if (startMins === null) startMins = 9 * 60;
    startMins = Math.max(7 * 60, Math.min(18 * 60, startMins));
    if (endMins === null || endMins <= startMins) {
      endMins = Math.min(19 * 60, startMins + 90);
    }
    const startTime = formatMinutesToHHMM(startMins);
    const endTime = formatMinutesToHHMM(endMins);
    const reason =
      typeof obj.reason === 'string' && obj.reason.trim()
        ? obj.reason.trim().slice(0, 160)
        : 'Pinned site visit';

    out.push({
      id:
        typeof obj.id === 'string' && obj.id.trim()
          ? obj.id.trim().slice(0, 64)
          : `pin-manual-${i}-${normalizeNameForMatch(project).slice(0, 12)}`,
      engineer,
      project,
      timeSlot: `${startTime}–${endTime}`,
      startTime,
      endTime,
      reason,
      source: 'Manual',
    });
  }
  return out;
}

function parseTimeFromFreeText(text: string): number | null {
  const m = /\b(\d{1,2})(?::(\d{2}))?\s*(am|pm)\b/i.exec(text);
  if (!m) return null;
  let hour = Number(m[1]);
  const minute = m[2] ? Number(m[2]) : 0;
  const ampm = m[3].toLowerCase();
  if (!Number.isFinite(hour) || hour < 1 || hour > 12 || minute < 0 || minute > 59) return null;
  if (ampm === 'pm' && hour < 12) hour += 12;
  if (ampm === 'am' && hour === 12) hour = 0;
  const mins = hour * 60 + minute;
  return mins >= 7 * 60 && mins <= 18 * 60 ? mins : null;
}

export function extractAutoPinnedAppointments(
  digest: ErpCompactDigest,
  recentWhatsapp: PmCrossCheckContext['recentWhatsappMessages'] = [],
  manualPins: ErpAppointmentPin[] = []
): ErpAppointmentPin[] {
  const out: ErpAppointmentPin[] = [...manualPins];
  const seenKey = new Set(
    manualPins.map(
      (p) => `${normalizeNameForMatch(p.engineer)}::${normalizeNameForMatch(p.project)}`
    )
  );
  const projectByNorm = new Map(
    digest.activeProjects.map((p) => [normalizeNameForMatch(p.name), p])
  );

  const tryAddAutoPin = (
    projectName: string,
    engineerHint: string,
    text: string,
    source: 'Auto-ERP' | 'Auto-WhatsApp',
    idx: number
  ) => {
    if (out.length >= 24) return;
    if (!/(meeting|appointment|municipality|nagarpalika|client visit|inspection|dhalan|pour|cast)/i.test(text)) {
      return;
    }
    const startMins = parseTimeFromFreeText(text);
    if (startMins === null) return;
    const matchedProj =
      projectByNorm.get(normalizeNameForMatch(projectName)) ??
      digest.activeProjects.find((p) => {
        const pn = normalizeNameForMatch(p.name);
        const tn = normalizeNameForMatch(projectName || text);
        return pn.length >= 4 && tn.includes(pn);
      });
    const project = matchedProj?.name || projectName;
    const engineer = matchedProj?.engineer || engineerHint;
    if (!project || !engineer) return;

    const dedupeKey = `${normalizeNameForMatch(engineer)}::${normalizeNameForMatch(project)}`;
    if (seenKey.has(dedupeKey)) return;
    seenKey.add(dedupeKey);

    const isPour = /(dhalan|pour|cast)/i.test(text);
    const clampedStart = Math.max(9 * 60, Math.min(16 * 60, startMins));
    const endMins = Math.min(17 * 60, clampedStart + (isPour ? 90 : 60));
    const startTime = formatMinutesToHHMM(clampedStart);
    const endTime = formatMinutesToHHMM(endMins);

    out.push({
      id: `pin-${source === 'Auto-ERP' ? 'erp' : 'wa'}-${idx}`,
      engineer,
      project,
      timeSlot: `${startTime}–${endTime}`,
      startTime,
      endTime,
      reason: text.replace(/\s+/g, ' ').trim().slice(0, 140),
      source,
    });
  };

  (digest.lastSiteReports ?? []).forEach((rep, idx) => {
    const combined = [rep.decisions, rep.problems, ...rep.workItems].filter(Boolean).join(' · ');
    tryAddAutoPin(rep.project, rep.engineer, combined, 'Auto-ERP', idx);
  });

  recentWhatsapp.forEach((wa, idx) => {
    tryAddAutoPin(wa.site || wa.group, wa.sender, wa.summary, 'Auto-WhatsApp', idx);
  });

  return out.sort((a, b) => a.startTime.localeCompare(b.startTime));
}

function classifyDispatchPriority(
  rep: ErpDigestLastSiteReport | undefined,
  plan: ErpSitePlan | undefined,
  isPinned: boolean
): ErpDispatchPriority {
  if (isPinned) return 'Pinned';
  const text = [
    ...(rep?.workItems ?? []),
    ...(rep?.workPlanToday ?? []),
    ...(rep?.workPlanTomorrow ?? []),
    rep?.problems ?? '',
    rep?.decisions ?? '',
    ...(rep?.requirementItems ?? []),
    rep?.rawFallbackText ?? '',
  ]
    .join(' ')
    .toLowerCase();
  if (/\b(dhalan|pour|pouring|casting|cast\b|concret\w*|slab cast)\b/.test(text)) {
    return 'Concrete Pour';
  }
  if (plan?.matchedSopCodes.some((c) => /^HP-\d{2}/.test(c))) {
    return 'Hold Point';
  }
  if (rep?.problems) return 'Blocker';
  if (!rep || (rep.isTodayMissing && (rep.daysSinceLastReport ?? 99) >= 2)) {
    return 'Stale DSR';
  }
  return 'Routine QC';
}

const PRIORITY_RANK: Record<ErpDispatchPriority, number> = {
  Pinned: 0,
  'Concrete Pour': 1,
  'Hold Point': 2,
  Blocker: 3,
  'Stale DSR': 4,
  'Routine QC': 5,
};

export function buildDeterministicEngineerDispatches(
  digest: ErpCompactDigest,
  sitePlans: ErpSitePlan[],
  pins: ErpAppointmentPin[],
  pmSites: PmSiteRef[]
): ErpEngineerDispatch[] {
  const WORK_START = 9 * 60; // 09:00
  const WORK_END = 17 * 60; // 17:00
  const lastReportByProject = new Map(
    (digest.lastSiteReports ?? []).map((r) => [normalizeNameForMatch(r.project), r])
  );
  const planByProject = new Map(
    sitePlans.map((sp) => [normalizeNameForMatch(sp.project), sp])
  );
  const missingSet = new Set(
    (digest.missingTodayReports ?? []).map((m) => normalizeNameForMatch(m.project))
  );

  // Group ALL active projects (14-15+) by engineer
  const engProjects = new Map<string, typeof digest.activeProjects>();
  for (const p of digest.activeProjects) {
    const eng = p.engineer.trim() || 'Unassigned';
    const list = engProjects.get(eng) ?? [];
    list.push(p);
    engProjects.set(eng, list);
  }
  // Ensure any pinned engineer appears even if not spelled identically on project
  for (const pin of pins) {
    if (!Array.from(engProjects.keys()).some((k) => normalizeNameForMatch(k) === normalizeNameForMatch(pin.engineer))) {
      engProjects.set(pin.engineer, []);
    }
  }

  const dispatches: ErpEngineerDispatch[] = [];

  for (const [engineer, projects] of engProjects.entries()) {
    const engPins = pins.filter(
      (pin) => normalizeNameForMatch(pin.engineer) === normalizeNameForMatch(engineer)
    );
    const pinByProject = new Map<string, ErpAppointmentPin>();
    for (const pin of engPins) {
      pinByProject.set(normalizeNameForMatch(pin.project), pin);
    }

    type Candidate = {
      project: string;
      siteId: string;
      location: string;
      cluster: string;
      rep?: ErpDigestLastSiteReport;
      plan?: ErpSitePlan;
      pin?: ErpAppointmentPin;
      priority: ErpDispatchPriority;
      isMissing: boolean;
      isStale: boolean;
    };

    const candidates: Candidate[] = projects.map((proj) => {
      const norm = normalizeNameForMatch(proj.name);
      const rep = lastReportByProject.get(norm);
      const plan = planByProject.get(norm);
      const pin = pinByProject.get(norm);
      const isMissing = missingSet.has(norm) || Boolean(rep?.isTodayMissing);
      const isStale = Boolean(rep && rep.lastReportDate !== digest.snapshotDate);
      const location = proj.location || rep?.location || '';
      return {
        project: proj.name,
        siteId: matchProjectToSiteId(proj.name, pmSites),
        location,
        cluster: normalizeLocationCluster(location, proj.name),
        rep,
        plan,
        pin,
        priority: classifyDispatchPriority(rep, plan, Boolean(pin)),
        isMissing,
        isStale,
      };
    });

    // Include manual pins targeting projects not in this engineer's default ERP list
    for (const pin of engPins) {
      const norm = normalizeNameForMatch(pin.project);
      if (!candidates.some((c) => normalizeNameForMatch(c.project) === norm)) {
        const rep = lastReportByProject.get(norm);
        const plan = planByProject.get(norm);
        candidates.push({
          project: pin.project,
          siteId: matchProjectToSiteId(pin.project, pmSites),
          location: rep?.location || '',
          cluster: normalizeLocationCluster(rep?.location || '', pin.project),
          rep,
          plan,
          pin,
          priority: 'Pinned',
          isMissing: missingSet.has(norm) || Boolean(rep?.isTodayMissing),
          isStale: Boolean(rep && rep.lastReportDate !== digest.snapshotDate),
        });
      }
    }

    // Track occupied intervals from pinned appointments
    const occupied: Array<{ start: number; end: number; cluster: string }> = [];
    const slotItems: ErpDispatchSlot[] = [];

    for (const c of candidates.filter((x) => Boolean(x.pin))) {
      const pin = c.pin!;
      const startM = parseHHMMToMinutes(pin.startTime) ?? WORK_START;
      const endM = parseHHMMToMinutes(pin.endTime) ?? Math.min(WORK_END, startM + 90);
      occupied.push({ start: startM, end: endM, cluster: c.cluster });
      slotItems.push(buildSlotFromCandidate(c, formatMinutesToHHMM(startM), formatMinutesToHHMM(endM), true));
    }

    // Cluster unpinned sites by ERP location, ordering clusters by highest-priority site first
    const unpinned = candidates.filter((x) => !x.pin);
    const clusterRank = new Map<string, number>();
    for (const c of unpinned) {
      const cur = clusterRank.get(c.cluster) ?? 99;
      if (PRIORITY_RANK[c.priority] < cur) clusterRank.set(c.cluster, PRIORITY_RANK[c.priority]);
    }
    unpinned.sort((a, b) => {
      const cA = clusterRank.get(a.cluster) ?? 99;
      const cB = clusterRank.get(b.cluster) ?? 99;
      if (cA !== cB) return cA - cB;
      if (a.cluster !== b.cluster) return a.cluster.localeCompare(b.cluster);
      return PRIORITY_RANK[a.priority] - PRIORITY_RANK[b.priority];
    });

    // Place unpinned visits inside free 09:00-17:00 windows (60-90 min slots + transit gap)
    const findNextSlot = (duration: number, cluster: string): { start: number; end: number } | null => {
      occupied.sort((a, b) => a.start - b.start);
      let cursor = WORK_START;
      for (const occ of occupied) {
        const bufferBefore = cursor > WORK_START ? 15 : 0;
        const candidateStart = cursor + bufferBefore;
        const bufferAfter = occ.cluster === cluster ? 0 : 15;
        if (candidateStart + duration + bufferAfter <= occ.start) {
          return { start: candidateStart, end: candidateStart + duration };
        }
        if (occ.end > cursor) cursor = occ.end;
      }
      const tailBuffer = cursor > WORK_START ? 15 : 0;
      const tailStart = cursor + tailBuffer;
      if (tailStart + duration <= WORK_END) {
        return { start: tailStart, end: tailStart + duration };
      }
      // Tighten to 60 min if 90 min doesn't fit
      if (duration > 60 && tailStart + 60 <= WORK_END) {
        return { start: tailStart, end: tailStart + 60 };
      }
      return null;
    };

    for (const c of unpinned) {
      const desiredDuration =
        c.priority === 'Concrete Pour' || c.priority === 'Hold Point' ? 90 : 60;
      const fit = findNextSlot(desiredDuration, c.cluster);
      if (fit) {
        occupied.push({ start: fit.start, end: fit.end, cluster: c.cluster });
        slotItems.push(
          buildSlotFromCandidate(c, formatMinutesToHHMM(fit.start), formatMinutesToHHMM(fit.end), false)
        );
      } else {
        // Keep overflow sites visible as end-of-day remote check-in (never silently drop any of 14-15 sites)
        slotItems.push(buildSlotFromCandidate(c, '16:30', '17:00', false));
      }
    }

    slotItems.sort((a, b) => a.startTime.localeCompare(b.startTime));

    const locationClusters = Array.from(
      new Set(candidates.map((c) => c.cluster).filter(Boolean))
    );
    const assignedSites = candidates.map((c) => c.project);
    const missingReports = candidates.filter((c) => c.isMissing).map((c) => c.project);
    const pinnedCount = slotItems.filter((s) => s.isPinned).length;

    const waLines = [
      `Good morning ${engineer} ji — Today's JCG Site Route (${digest.snapshotDate}):`,
      ...slotItems.map((s) => {
        const loc = s.location ? ` (${s.location})` : '';
        const sop = s.sopCodes.length > 0 ? ` [${s.sopCodes.slice(0, 2).join('/')}]` : '';
        const staleNote = s.isTodayDsrMissing
          ? s.sourceReportDate
            ? ` (using ${s.sourceReportDate} DSR — submit today's DSR)`
            : ' (no DSR yet — submit today)'
          : '';
        return `• ${s.startTime}–${s.endTime}: ${s.project}${loc} — ${s.visitReason}${sop}${staleNote}`;
      }),
      ...slotItems.slice(0, 3).flatMap((s) =>
        s.dutyChecklist[0] ? [`  → ${s.project}: ${s.dutyChecklist[0]}`] : []
      ),
      ...(missingReports.length > 0
        ? [`Please upload today's ERP DSR before 5 PM for: ${missingReports.join(', ')}.`]
        : []),
      `Confirm pani halne/curing, PPE, mistri count & tomorrow's saria/cement/baluwa/gitti order by 4 PM.`,
    ];

    dispatches.push({
      engineer,
      locationClusters,
      assignedSites,
      missingReports,
      pinnedCount,
      slots: slotItems,
      whatsappSchedule: waLines.join('\n'),
    });
  }

  return dispatches.sort((a, b) => {
    const aUrg = a.slots.filter((s) => s.priorityTag === 'Concrete Pour' || s.priorityTag === 'Pinned').length;
    const bUrg = b.slots.filter((s) => s.priorityTag === 'Concrete Pour' || s.priorityTag === 'Pinned').length;
    if (bUrg !== aUrg) return bUrg - aUrg;
    return b.slots.length - a.slots.length;
  });

  function buildSlotFromCandidate(
    c: {
      project: string;
      siteId: string;
      location: string;
      rep?: ErpDigestLastSiteReport;
      plan?: ErpSitePlan;
      pin?: ErpAppointmentPin;
      priority: ErpDispatchPriority;
      isMissing: boolean;
      isStale: boolean;
    },
    startTime: string,
    endTime: string,
    isPinned: boolean
  ): ErpDispatchSlot {
    const visitReason = isPinned && c.pin
      ? c.pin.reason
      : c.priority === 'Concrete Pour'
        ? 'Concrete pour (dhalan) supervision'
        : c.priority === 'Hold Point'
          ? `${c.plan?.stageSummary || 'Hold Point inspection'}`
          : c.priority === 'Blocker'
            ? `Resolve blocker: ${(c.rep?.problems || '').slice(0, 72)}`
            : c.priority === 'Stale DSR'
              ? `Catch-up visit & DSR check (last ${c.rep?.lastReportDate || 'none'})`
              : c.plan?.stageSummary || 'Routine QC & progress check';

    const dutyChecklist = c.plan?.actionPlan.slice(0, 3) ?? [
      `Inspect aajako kaam, mistri/labor count & morning photos.`,
      `Verify curing (pani halne), safety PPE & material stock vs requirements.`,
    ];
    const considerations: string[] = [];
    if (c.rep?.manpowerNote) considerations.push(`Last manpower: ${c.rep.manpowerNote}`);
    if (c.rep?.requirementItems.length) {
      considerations.push(`Materials needed: ${c.rep.requirementItems.slice(0, 2).join(', ')}`);
    }
    if (c.isMissing) {
      considerations.push(
        c.rep?.lastReportDate
          ? `Using ${c.rep.lastReportDate} report (${c.rep.daysSinceLastReport ?? '?'}d old) — today's DSR missing.`
          : 'No ERP report found yet — file initial DSR today.'
      );
    }
    if (c.plan?.nextChecks[0]) considerations.push(c.plan.nextChecks[0]);

    return {
      id: `ds-${normalizeNameForMatch(c.project).slice(0, 14) || 'x'}-${startTime.replace(':', '')}`,
      startTime,
      endTime,
      project: c.project,
      siteId: c.siteId,
      location: c.location,
      visitReason: visitReason.slice(0, 140),
      priorityTag: c.priority,
      sourceReportDate: c.rep?.lastReportDate ?? null,
      daysSinceLastReport: c.rep?.daysSinceLastReport ?? null,
      isUsingStaleReport: c.isStale,
      isTodayDsrMissing: c.isMissing,
      sopCodes: c.plan?.matchedSopCodes.slice(0, 4) ?? ['SOP-DAILY'],
      dutyChecklist,
      considerations: considerations.slice(0, 3),
      isPinned,
      ...(isPinned && c.pin ? { pinSource: c.pin.source } : {}),
    };
  }
}

function sanitizeEngineerDispatches(
  raw: unknown,
  digest: ErpCompactDigest,
  fallbackDispatches: ErpEngineerDispatch[],
  pins: ErpAppointmentPin[],
  pmSites: PmSiteRef[]
): ErpEngineerDispatch[] {
  if (!Array.isArray(raw) || raw.length === 0) return fallbackDispatches;
  const lastReportByProject = new Map(
    (digest.lastSiteReports ?? []).map((r) => [normalizeNameForMatch(r.project), r])
  );
  const projectByNorm = new Map(
    digest.activeProjects.map((p) => [normalizeNameForMatch(p.name), p])
  );
  const missingSet = new Set(
    (digest.missingTodayReports ?? []).map((m) => normalizeNameForMatch(m.project))
  );
  const out: ErpEngineerDispatch[] = [];
  const seenEngineers = new Set<string>();

  for (const entry of raw.slice(0, 15)) {
    if (!entry || typeof entry !== 'object') continue;
    const obj = entry as Record<string, unknown>;
    const engineer = typeof obj.engineer === 'string' ? obj.engineer.trim().slice(0, 60) : '';
    if (!engineer) continue;
    seenEngineers.add(normalizeNameForMatch(engineer));

    const slots: ErpDispatchSlot[] = [];
    if (Array.isArray(obj.slots)) {
      for (let i = 0; i < Math.min(obj.slots.length, 10); i++) {
        const s = obj.slots[i];
        if (!s || typeof s !== 'object') continue;
        const so = s as Record<string, unknown>;
        const project = typeof so.project === 'string' ? so.project.trim().slice(0, 100) : '';
        if (!project) continue;

        const normProj = normalizeNameForMatch(project);
        const rep = lastReportByProject.get(normProj);
        const activeProj = projectByNorm.get(normProj);
        const matchedPin = pins.find(
          (p) =>
            normalizeNameForMatch(p.engineer) === normalizeNameForMatch(engineer) &&
            normalizeNameForMatch(p.project) === normProj
        );

        const startM = parseHHMMToMinutes(typeof so.startTime === 'string' ? so.startTime : '') ?? 9 * 60 + i * 60;
        const endM = parseHHMMToMinutes(typeof so.endTime === 'string' ? so.endTime : '') ?? Math.min(17 * 60, startM + 60);
        const startTime = formatMinutesToHHMM(Math.max(7 * 60, Math.min(17 * 60, startM)));
        const endTime = formatMinutesToHHMM(Math.max(startM + 30, Math.min(18 * 60, endM)));

        const priorityTag = VALID_DISPATCH_PRIORITIES.has(so.priorityTag as ErpDispatchPriority)
          ? (so.priorityTag as ErpDispatchPriority)
          : matchedPin
            ? 'Pinned'
            : 'Routine QC';

        const sourceReportDate =
          rep?.lastReportDate ||
          (typeof so.sourceReportDate === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(so.sourceReportDate.trim())
            ? so.sourceReportDate.trim()
            : null);
        const isTodayDsrMissing = missingSet.has(normProj) || Boolean(so.isTodayDsrMissing);
        const isUsingStaleReport = Boolean(
          sourceReportDate && sourceReportDate !== digest.snapshotDate
        );

        const rawSiteId = typeof so.siteId === 'string' ? so.siteId.trim() : '';
        const siteId =
          rawSiteId && pmSites.some((p) => p.id === rawSiteId)
            ? rawSiteId
            : matchProjectToSiteId(project, pmSites);

        slots.push({
          id: `ds-ai-${i}-${normProj.slice(0, 14) || 'x'}`,
          startTime,
          endTime,
          project,
          siteId,
          location:
            (typeof so.location === 'string' && so.location.trim().slice(0, 80)) ||
            activeProj?.location ||
            rep?.location ||
            '',
          visitReason:
            typeof so.visitReason === 'string' ? so.visitReason.trim().slice(0, 140) : 'Site inspection',
          priorityTag,
          sourceReportDate,
          daysSinceLastReport: rep?.daysSinceLastReport ?? null,
          isUsingStaleReport,
          isTodayDsrMissing,
          sopCodes: sanitizeStringArray(so.sopCodes, 5, 24),
          dutyChecklist: sanitizeStringArray(so.dutyChecklist, 5, 200),
          considerations: sanitizeStringArray(so.considerations, 4, 200),
          isPinned: Boolean(so.isPinned || matchedPin),
          ...(matchedPin ? { pinSource: matchedPin.source } : {}),
        });
      }
    }

    if (slots.length === 0) continue;
    slots.sort((a, b) => a.startTime.localeCompare(b.startTime));

    out.push({
      engineer,
      locationClusters: sanitizeStringArray(obj.locationClusters, 6, 40),
      assignedSites: sanitizeStringArray(obj.assignedSites, 15, 80),
      missingReports: sanitizeStringArray(obj.missingReports, 15, 80),
      pinnedCount: slots.filter((s) => s.isPinned).length,
      slots,
      whatsappSchedule:
        typeof obj.whatsappSchedule === 'string'
          ? obj.whatsappSchedule.trim().slice(0, 2200)
          : '',
    });
  }

  // Never silently lose an active engineer if Gemini omitted one
  for (const fb of fallbackDispatches) {
    if (!seenEngineers.has(normalizeNameForMatch(fb.engineer))) {
      out.push(fb);
    }
  }

  return out.length > 0 ? out : fallbackDispatches;
}

function deriveEngineerDirectivesFromDispatches(
  dispatches: ErpEngineerDispatch[],
  fallbackDirectives: ErpEngineerDirective[]
): ErpEngineerDirective[] {
  if (dispatches.length === 0) return fallbackDirectives;
  const fallbackByEng = new Map(
    fallbackDirectives.map((d) => [normalizeNameForMatch(d.engineer), d])
  );
  return dispatches.map((d) => {
    const fb = fallbackByEng.get(normalizeNameForMatch(d.engineer));
    const sopRefs = Array.from(new Set(d.slots.flatMap((s) => s.sopCodes))).slice(0, 6);
    const sopPlan = d.slots
      .slice(0, 4)
      .map((s) => `${s.startTime}–${s.endTime} ${s.project}: ${s.dutyChecklist[0] || s.visitReason}`);
    return {
      engineer: d.engineer,
      sites: d.assignedSites,
      missingReports: d.missingReports,
      priorities: d.slots.slice(0, 5).map((s) => `${s.startTime} ${s.project} — ${s.visitReason}`),
      watchOuts: Array.from(new Set(d.slots.flatMap((s) => s.considerations))).slice(0, 4),
      ...(sopRefs.length > 0 ? { sopRefs } : fb?.sopRefs ? { sopRefs: fb.sopRefs } : {}),
      ...(sopPlan.length > 0 ? { sopPlan } : fb?.sopPlan ? { sopPlan: fb.sopPlan } : {}),
      whatsappMessage: d.whatsappSchedule || fb?.whatsappMessage || '',
    };
  });
}

export function sanitizePmBriefing(
  parsed: Record<string, unknown>,
  digest: ErpCompactDigest,
  fallbackBriefing: ErpPmBriefing,
  pmSites: PmSiteRef[] = [],
  pins: ErpAppointmentPin[] = []
): ErpPmBriefing {
  const redFlags = sanitizeRedFlags(parsed.red_flags, digest, pmSites);
  const rawDirectives = sanitizeEngineerDirectives(parsed.engineer_directives);
  const simonBrief = sanitizeSimonBrief(parsed.simon_brief, fallbackBriefing.simonBrief);
  const procurementList = sanitizeProcurementList(
    parsed.procurement_list,
    fallbackBriefing.procurementList
  );
  const crossCheckFindings = sanitizeCrossCheckFindings(parsed.cross_check_findings);
  const sitePlans = sanitizeSitePlans(parsed.site_plans, digest, pmSites);
  const engineerDispatches = sanitizeEngineerDispatches(
    parsed.engineer_dispatches,
    digest,
    fallbackBriefing.engineerDispatches ?? [],
    pins,
    pmSites
  );
  const engineerDirectives =
    rawDirectives.length > 0
      ? rawDirectives
      : deriveEngineerDirectivesFromDispatches(
          engineerDispatches,
          fallbackBriefing.engineerDirectives
        );
  const tomorrowPlan = buildTomorrowEngineerPlan({
    snapshotDate: digest.snapshotDate,
    digest,
    todayDispatches: engineerDispatches,
    todayDirectives: engineerDirectives,
  });

  return {
    redFlags: redFlags.length > 0 ? redFlags : fallbackBriefing.redFlags,
    sitePlans: sitePlans.length > 0 ? sitePlans : fallbackBriefing.sitePlans,
    engineerDispatches,
    pinnedAppointments: pins.length > 0 ? pins : fallbackBriefing.pinnedAppointments ?? [],
    engineerDirectives,
    tomorrowEngineerDispatches: tomorrowPlan.engineerDispatches,
    tomorrowEngineerDirectives: tomorrowPlan.engineerDirectives,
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
  const text = [
    ...rep.workItems,
    ...(rep.workPlanToday ?? []),
    ...(rep.workPlanTomorrow ?? []),
    ...(rep.materialStock ?? []),
    rep.problems,
    ...rep.requirementItems,
    rep.decisions,
    rep.rawFallbackText ?? '',
  ]
    .join(' ')
    .toLowerCase();
  const codes: string[] = [];
  const plan: string[] = [];
  const checks: string[] = [];
  const hasNextDayCarryover =
    Boolean(rep.workPlanTomorrow && rep.workPlanTomorrow.length > 0) &&
    (rep.daysSinceLastReport ?? 0) >= 1;
  let stage =
    (hasNextDayCarryover && rep.workPlanTomorrow?.[0]) ||
    (rep.workPlanToday && rep.workPlanToday[0]) ||
    rep.workItems[0] ||
    (rep.workPlanTomorrow && rep.workPlanTomorrow[0]) ||
    'Routine site activity';
  let suggestedActionType: ErpSuggestedActionType = 'note';
  let suggestedTitle = `Follow up ${rep.project} (${rep.lastReportDate})`;
  let blockerCategory: ErpSitePlan['blockerCategory'];
  let suggestedElementType: ErpSitePlan['suggestedElementType'];
  let suggestedElementLabel: string | undefined;

  const tomorrowConcreteText = (rep.workPlanTomorrow ?? []).join(' ');
  const isTomorrowPlannedPour =
    (rep.daysSinceLastReport ?? 0) >= 1 && CONCRETE_VERB_RE.test(tomorrowConcreteText);
  const concreteFocusText = isTomorrowPlannedPour ? tomorrowConcreteText : text;

  if (/\b(stair|stairs|staircase|stairway|bharyang|waist\s*slab)\b/.test(concreteFocusText.toLowerCase())) {
    codes.push('HP-06', 'CURING-STAIR', 'RATIO-1:2:3');
    stage = isTomorrowPlannedPour
      ? `TODAY: Staircase concreting (dhalan)`
      : 'Staircase formwork / rebar / dhalan stage';
    plan.push(
      isTomorrowPlannedPour
        ? 'Pre-pour staircase check (HP-06): verify waist-slab rebar, riser/tread formwork, props, cover blocks & stoppers BEFORE dhalan.'
        : 'Verify staircase reinforcement, shuttering level/props, cover blocks & step risers (HP-06).'
    );
    plan.push('Use OPC cement (Shivam/United 43G), 1:2:3 mix ratio, calibrated bucket, mixer & vibrator.');
    plan.push(
      `Curing plan: de-shutter staircase after ${CURING_RULES.Staircase.deshutterDays} days; continue wet curing up to ${CURING_RULES.Staircase.curingDays} days.`
    );
    checks.push('PPE helmets/jackets, 75%+ water tank stock & tripal protection');
    checks.push('Capture before/during/after staircase pour photos & start curing timer');
    if (CONCRETE_VERB_RE.test(text)) {
      suggestedActionType = 'timer';
      suggestedElementType = 'Staircase';
      suggestedElementLabel = `${rep.project} Staircase`;
      suggestedTitle = isTomorrowPlannedPour
        ? `TODAY staircase dhalan curing timer (${digest.snapshotDate})`
        : `Start staircase curing timer (${rep.lastReportDate})`;
    }
  } else if (/\b(slab|roof|roofing|dhalan|conduit|fan box|formwork|shuttering)\b/.test(text) && !/\b(column|columns|pillar|pillars)\b/.test(text)) {
    codes.push('HP-06', 'CURING-SLAB', 'RATIO-1:2:3');
    stage = isTomorrowPlannedPour
      ? 'TODAY: Slab concreting (dhalan)'
      : 'Slab / shuttering / dhalan stage';
    plan.push('Verify slab/beam rebar spacing, crank, laps, cover blocks & electrical conduits before dhalan (HP-06).');
    plan.push('Check OPC cement (Shivam/United 43G), 1:2:3 mix ratio, calibrated bucket, mixer & vibrator.');
    plan.push('Track slab curing timer: 3d water ponding + 21d curing/de-shutter.');
    checks.push('PPE helmets/jackets & tripal protection on neighbor property');
    checks.push('75%+ water tank stock confirmed');
    if (CONCRETE_VERB_RE.test(text)) {
      suggestedActionType = 'timer';
      suggestedElementType = 'Slab';
      suggestedElementLabel = `${rep.project} Slab`;
      suggestedTitle = isTomorrowPlannedPour
        ? `TODAY slab dhalan curing timer (${digest.snapshotDate})`
        : `Start slab curing timer (${rep.lastReportDate})`;
    }
  } else if (/\b(column|columns|pillar|pillars|tie beam|dpc|beam|beams)\b/.test(text)) {
    codes.push(/\b(dpc|upper|tie beam)\b/.test(text) ? 'HP-05' : 'HP-04', 'CURING-COL', 'RATIO-1:2:3');
    const colMatch = /(\d+\s*(?:ground|first|1st|second|2nd|gf|ff)?\s*(?:floor)?\s*(?:columns?|pillars?))/i.exec(text);
    const colLabel = colMatch ? colMatch[1].trim() : /\b(tie beam|dpc|beam)\b/.test(text) ? 'Beam / DPC' : 'Column';
    stage = CONCRETE_VERB_RE.test(text)
      ? isTomorrowPlannedPour
        ? `TODAY: ${colLabel} concreting (dhalan)`
        : `Column concreting (${colLabel})`
      : 'Column / tie beam / DPC stage';
    plan.push(
      isTomorrowPlannedPour
        ? `Pre-pour check for today's ${colLabel} dhalan: shuttering plumb/tightness, cover blocks, rebar spacing & 1:2:3 mix before pouring.`
        : CONCRETE_VERB_RE.test(text) && (rep.daysSinceLastReport ?? 0) >= 1
          ? `Verify whether ${rep.lastReportDate} planned ${colLabel} concreting finished; inspect honeycombing & start 24h de-shutter + 10d gunny-bag curing.`
          : 'Check shuttering plumb/tightness, cover blocks & rebar size before concreting (HP-04/HP-05).'
    );
    plan.push('De-shutter column/tie beam after 24 hrs and cure 10 days with wet gunny bag.');
    checks.push('1:2:3 mix ratio, OPC cement stock & before/after photos');
    suggestedActionType = 'timer';
    suggestedElementType = 'Column/Beam';
    suggestedElementLabel = `${colLabel}`;
    suggestedTitle = `${rep.project} ${colLabel} curing timer`;
  } else if (/\b(footing|excavat\w*|pcc|soling|foundation|layout|setback)\b/.test(text)) {
    codes.push(/\b(footing|rebar)\b/.test(text) ? 'HP-03' : 'HP-01/HP-02', 'RATIO-1:2:3');
    stage = 'Layout / excavation / footing stage';
    plan.push('Confirm ROW, setbacks, diagonal & benchmark level against approved naksha (HP-01/HP-02).');
    plan.push('Verify loose soil removed, dewatering done, cover blocks placed & 1:2:3 mix ratio before PCC/footing.');
    checks.push('Overall excavation/footing photo captured');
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
    suggestedTitle = trimAtWordBoundary(rep.problems, 110);
    blockerCategory = /cement|steel|rebar|sand|baluwa|gitti|brick|stock|material/.test(text)
      ? 'Material'
      : /drawing|design|map|naksha/.test(text)
        ? 'Drawing'
        : 'General';
    plan.unshift(`Resolve reported issue first: ${trimAtWordBoundary(rep.problems, 140)}`);
  } else if (rep.daysSinceLastReport !== null && rep.daysSinceLastReport >= 1) {
    plan.unshift(`Submit missing ${digest.snapshotDate} DSR (last filed ${rep.lastReportDate}, ${rep.daysSinceLastReport}d ago).`);
  }

  const nextDaySnippet =
    rep.workPlanTomorrow && rep.workPlanTomorrow.length > 0
      ? ` Next-day plan → today: ${rep.workPlanTomorrow.join('; ')}.`
      : '';
  const directive = `${rep.project} (${stage}): follow ${codes.join('/')} — ${plan[0]}${nextDaySnippet} Confirm pani halne/curing, mistri count & tomorrow's material order before 4 PM.`;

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
    engineerDirective: trimAtWordBoundary(directive, 560),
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
  pmSites: PmSiteRef[] = [],
  pins: ErpAppointmentPin[] = []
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
    .slice(0, 25)
    .map((rep) => inferSopGuidanceFromReport(rep, digest, pmSites));

  const engineerDispatches = buildDeterministicEngineerDispatches(
    digest,
    sitePlans,
    pins,
    pmSites
  );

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

  const tomorrowPlan = buildTomorrowEngineerPlan({
    snapshotDate: digest.snapshotDate,
    digest,
    todayDispatches: engineerDispatches,
    todayDirectives: engineerDirectives,
  });

  return {
    summary_markdown: summaryLines.join('\n'),
    action_items: actionItems.slice(0, 15),
    pmBriefing: {
      redFlags: redFlags.slice(0, 14),
      sitePlans,
      engineerDispatches,
      pinnedAppointments: pins,
      engineerDirectives,
      tomorrowEngineerDispatches: tomorrowPlan.engineerDispatches,
      tomorrowEngineerDirectives: tomorrowPlan.engineerDirectives,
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

const PER_SITE_ANALYSIS_JSON_SCHEMA = {
  type: 'object',
  additionalProperties: false,
  required: [
    'shiftedInterpretation',
    'headline',
    'priorityTag',
    'stageSummary',
    'matchedSopCodes',
    'concreteDetected',
    'materialCheck',
    'checklist',
    'watchOuts',
    'engineerDirective',
    'suggestedActions',
  ],
  properties: {
    shiftedInterpretation: { type: 'string' },
    headline: { type: 'string' },
    priorityTag: {
      type: 'string',
      enum: ['Concrete Pour', 'Hold Point', 'Pinned', 'Blocker', 'Stale DSR', 'Routine QC'],
    },
    stageSummary: { type: 'string' },
    matchedSopCodes: { type: 'array', items: { type: 'string' } },
    concreteDetected: {
      type: 'object',
      additionalProperties: false,
      required: ['detected', 'summary'],
      properties: {
        detected: { type: 'boolean' },
        elementType: {
          type: 'string',
          enum: ['Slab', 'Staircase', 'Column/Beam', 'Wall/Plaster', 'Beam-Wall Joint'],
        },
        elementLabel: { type: 'string' },
        estimatedCastDate: { type: 'string' },
        summary: { type: 'string' },
      },
    },
    materialCheck: {
      type: 'object',
      additionalProperties: false,
      required: ['status', 'summary', 'keyQuantities'],
      properties: {
        status: { type: 'string', enum: ['Sufficient', 'Tight', 'Shortage', 'Unknown'] },
        summary: { type: 'string' },
        keyQuantities: { type: 'array', items: { type: 'string' } },
      },
    },
    checklist: {
      type: 'array',
      items: {
        type: 'object',
        additionalProperties: false,
        required: ['source', 'text'],
        properties: {
          source: { type: 'string', enum: ['SOP', 'AI Advice'] },
          sopCode: { type: 'string' },
          text: { type: 'string' },
        },
      },
    },
    watchOuts: {
      type: 'array',
      items: {
        type: 'object',
        additionalProperties: false,
        required: ['source', 'text'],
        properties: {
          source: { type: 'string', enum: ['SOP', 'AI Advice'] },
          text: { type: 'string' },
        },
      },
    },
    engineerDirective: { type: 'string' },
    suggestedActions: {
      type: 'array',
      items: {
        type: 'object',
        additionalProperties: false,
        required: ['type', 'title'],
        properties: {
          type: { type: 'string', enum: ['blocker', 'timer', 'note'] },
          title: { type: 'string' },
          reason: { type: 'string' },
          blockerCategory: {
            type: 'string',
            enum: ['Drawing', 'Material', 'Machine', 'Safety', 'Client', 'Neighbor', 'General'],
          },
          elementType: {
            type: 'string',
            enum: ['Slab', 'Staircase', 'Column/Beam', 'Wall/Plaster', 'Beam-Wall Joint'],
          },
          elementLabel: { type: 'string' },
          castDate: { type: 'string' },
        },
      },
    },
  },
} as const;

const PER_SITE_SYSTEM_INSTRUCTION = [
  'You are a senior construction QA/QC engineer & PM assistant for Jadan Construction Group (Nepal).',
  'Analyze ONLY this ONE site deeply using ALL sections of its last 3 Daily Site Reports (DSRs): `workCompleted`, `workPlanToday`, `workPlanTomorrow`, `materialStock`, `receivedItems`, `consumedItems`, `requirementItems`, `manpower`, `problems`, `decisions`, and `rawFallbackText`.',
  'NEVER miss concrete pours, columns, slabs, stairs, compound walls, tree cutting, rebar, or stock quantities mentioned in ANY section (especially `workPlanToday` and `workPlanTomorrow`!).',
  '',
  'CRITICAL DATE-SHIFT RULE:',
  '- Compare each report `date` to `TODAY_DATE`.',
  '- If the latest report is from 1 day ago (e.g., Dec 31 read on Jan 1):',
  '  • Its `workPlanTomorrow` items are TODAY\'s active work! If `workPlanTomorrow` schedules a concrete pour/dhalan (e.g. "dhalan for staircase tomorrow"), treat it as **TODAY\'s planned pour**: set `concreteDetected.estimatedCastDate = TODAY_DATE`, title `headline` as "TODAY: <element> concrete pour (dhalan) — pre-pour checks & curing plan", give detailed pre-pour checks, cement/sand/gitti stock math, and curing schedule!',
  '  • Classify elements accurately: `Staircase` (15d de-shutter, 21d cure), `Slab` (3d ponding, 21d de-shutter/cure), `Column/Beam` (24h de-shutter, 10d gunny-bag cure).',
  '  • Its `workPlanToday` items (e.g. "Concreting of 6 ground floor column") likely took place on that report date — state in `shiftedInterpretation` to VERIFY completion, de-shuttering & start curing today!',
  '  • Do NOT treat a stale report\'s plan as unstarted without noting the date shift.',
  '',
  'SOP vs AI ADVICE RULE:',
  '- Tag every `checklist` and `watchOuts` item strictly as `"SOP"` (backed by `JCG_SOP_REFERENCE`, citing exact `sopCode` like `HP-04`, `HP-06`, `CURING-STAIR`, `CURING-COL`, `RATIO-1:2:3`) OR `"AI Advice"` (practical general construction judgment beyond the manual, e.g., wire clearance for tree cutting, tie-rod tightness, starter alignment, honeycomb check).',
  '',
  'MATERIAL SUFFICIENCY RULE:',
  '- Compare reported `materialStock` + `receivedItems` against planned concreting/masonry/rebar work.',
  '- Give a concise engineering estimate (e.g., "42 bags OPC cement covers ~6 GF columns + modest compound wall; tight if beam pour follows"). Set `status` to `Sufficient`, `Tight`, `Shortage`, or `Unknown`.',
  '',
  '1-TAP ACTION RULE:',
  '- If ANY staircase/column/beam/slab concreting or dhalan is scheduled TODAY (from yesterday\'s `workPlanTomorrow`) or was completed yesterday/planned on a past report, set `concreteDetected.detected = true` with exact `elementType` (`Staircase`, `Slab`, or `Column/Beam`), `elementLabel`, and `estimatedCastDate`, AND include a `timer` item in `suggestedActions`.',
  '- Include concise `blocker` or `note` actions where genuinely helpful (max 3 total actions).',
  '',
  'Return compact, crisp JSON strictly matching the schema. Use practical English with clear Nepali site terms (*dhalan*, *mistri*, *saria*, *farma*, *gitti/baluwa*, *pani halne*, *jodai*).',
].join('\n');

export function buildDeterministicSiteAnalysis(
  project: ErpDigestProject,
  history: ErpSiteReportEntry[],
  digest: ErpCompactDigest,
  pmSites: PmSiteRef[]
): ErpSiteAnalysis {
  const latest = history[0];
  const siteId = matchProjectToSiteId(project.name, pmSites);
  const lastDate = latest?.date ?? null;
  const daysAgo = latest?.daysSinceSnapshot ?? null;
  const isTodayMissing = !lastDate || lastDate !== digest.snapshotDate;

  const repForPlan: ErpDigestLastSiteReport = {
    project: project.name,
    code: project.code,
    location: project.location,
    engineer: project.engineer,
    lastReportDate: lastDate || digest.snapshotDate,
    daysSinceLastReport: daysAgo,
    isTodayMissing,
    status: latest?.status || 'Missing',
    weather: latest?.weather || '',
    manpowerNote: latest?.manpowerNote || '',
    ...(latest?.manpower ? { manpower: latest.manpower } : {}),
    workItems: latest?.workCompleted ?? [],
    workPlanToday: latest?.workPlanToday ?? [],
    workPlanTomorrow: latest?.workPlanTomorrow ?? [],
    materialStock: latest?.materialStock ?? [],
    receivedItems: latest?.receivedItems ?? [],
    consumedItems: latest?.consumedItems ?? [],
    receivedSummary: latest?.receivedSummary ?? '',
    consumedSummary: latest?.consumedSummary ?? '',
    requirementItems: latest?.requirementItems ?? [],
    problems: latest?.problems ?? '',
    decisions: latest?.decisions ?? '',
    reviewNote: latest?.reviewNote ?? '',
    rawFallbackText: latest?.rawFallbackText ?? '',
  };

  const plan = inferSopGuidanceFromReport(repForPlan, digest, pmSites);
  const priorityTag = classifyDispatchPriority(repForPlan, plan, false);

  let shiftedInterpretation = '';
  if (!latest) {
    shiftedInterpretation = `No ERP daily report found yet for ${project.name}. Collect initial site stage, manpower, and stock update today.`;
  } else if (isTodayMissing && (daysAgo ?? 0) >= 1) {
    const parts: string[] = [];
    if (latest.workPlanTomorrow.length > 0) {
      parts.push(
        `From ${latest.date} Next-Day Plan → TODAY's work: ${latest.workPlanTomorrow.join('; ')}`
      );
    }
    if (latest.workPlanToday.length > 0) {
      parts.push(
        `${latest.date} plan (${latest.workPlanToday.join('; ')}) shifted forward — verify if completed & check curing/QC today`
      );
    }
    shiftedInterpretation =
      parts.length > 0
        ? parts.join('. ')
        : `Using ${latest.date} report (${daysAgo}d ago); confirm today's active work and upload ${digest.snapshotDate} DSR.`;
  } else {
    const todayParts: string[] = [];
    if (latest.workPlanToday.length > 0) {
      todayParts.push(`Active today from ${latest.date} DSR: ${latest.workPlanToday.join('; ')}.`);
    }
    if (latest.workPlanTomorrow.length > 0) {
      todayParts.push(`Next-day plan queued: ${latest.workPlanTomorrow.join('; ')}.`);
    }
    shiftedInterpretation =
      todayParts.length > 0 ? todayParts.join(' ') : `DSR filed for ${latest.date}.`;
  }

  const tomorrowText = (latest?.workPlanTomorrow ?? []).join(' ');
  const todayPlanText = (latest?.workPlanToday ?? []).join(' ');
  const completedText = (latest?.workCompleted ?? []).join(' ');
  const allText = [completedText, todayPlanText, tomorrowText, latest?.rawFallbackText ?? '']
    .join(' ')
    .toLowerCase();

  const tomorrowHasConcrete = isTodayMissing && (daysAgo ?? 0) >= 1 && CONCRETE_VERB_RE.test(tomorrowText);
  const todayPlanHasConcrete = CONCRETE_VERB_RE.test(todayPlanText);
  const completedHasConcrete = CONCRETE_VERB_RE.test(completedText);
  const hasConcrete = tomorrowHasConcrete || todayPlanHasConcrete || completedHasConcrete || CONCRETE_VERB_RE.test(allText);

  const concreteFocusText = tomorrowHasConcrete
    ? tomorrowText
    : todayPlanHasConcrete
      ? todayPlanText
      : completedHasConcrete
        ? completedText
        : allText;
  const elementInfo = classifyConcreteElement(concreteFocusText);
  const concreteSourceLine =
    [
      ...(latest?.workPlanTomorrow ?? []),
      ...(latest?.workPlanToday ?? []),
      ...(latest?.workCompleted ?? []),
    ].find((w) => /concret|dhalan|pour|cast|stair|bharyang|column|pillar|beam|slab/i.test(w)) ||
    elementInfo.elementLabel;

  // Cast date: a tomorrow-plan pour from a 1-day-old DSR is TODAY (digest.snapshotDate);
  // from an N-day-old DSR (N>=2), shift forward 1 day from that report's date.
  const estimatedCastDate = tomorrowHasConcrete
    ? (daysAgo ?? 1) === 1
      ? digest.snapshotDate
      : latest?.date
        ? addDaysISO(latest.date, 1)
        : digest.snapshotDate
    : latest?.date || digest.snapshotDate;

  const isTodayPlannedPour = tomorrowHasConcrete && (daysAgo ?? 1) === 1;
  const concreteDetected: ErpSiteConcreteDetected = hasConcrete
    ? {
        detected: true,
        elementType: elementInfo.elementType,
        elementLabel: elementInfo.elementLabel,
        estimatedCastDate,
        summary: isTodayPlannedPour
          ? `TODAY's planned ${elementInfo.elementLabel} pour (from ${latest?.date} next-day plan): ${concreteSourceLine}. Pre-pour check + ${elementInfo.deshutterDays}d de-shutter / ${elementInfo.curingDays}d curing${elementInfo.pondingDays > 0 ? ` (${elementInfo.pondingDays}d ponding)` : ''}.`
          : `Detected ${elementInfo.elementLabel} concrete activity in ${latest?.date || 'latest'} DSR: ${concreteSourceLine}.`,
      }
    : { detected: false, summary: '' };

  const stockList = latest?.materialStock ?? [];
  const materialCheck: ErpSiteMaterialCheck =
    stockList.length > 0
      ? {
          status: hasConcrete ? 'Tight' : 'Unknown',
          summary: `${stockList.length} stock item(s) reported on ${latest?.date}. ${hasConcrete ? `Verify OPC cement, sand & gitti sufficiency for ${elementInfo.elementLabel} concrete volume.` : 'Cross-check stock vs planned work.'}`,
          keyQuantities: stockList.slice(0, 6),
        }
      : {
          status: hasConcrete ? 'Tight' : 'Unknown',
          summary: hasConcrete
            ? `No stock rows in latest DSR — confirm OPC cement, sand, gitti & water tank (75%+) before ${elementInfo.elementLabel} pour.`
            : 'No material stock rows in latest DSR.',
          keyQuantities: [],
        };

  const checklist: ErpSiteAnalysisChecklistItem[] = plan.actionPlan.slice(0, 4).map((text, idx) => ({
    source: idx < 2 ? 'SOP' : 'AI Advice',
    ...(idx < 2 && plan.matchedSopCodes[0] ? { sopCode: plan.matchedSopCodes[0] } : {}),
    text,
  }));

  const watchOuts: ErpSiteAnalysisWatchOut[] = [];
  if (latest?.manpowerNote) {
    watchOuts.push({ source: 'AI Advice', text: `Last manpower: ${latest.manpowerNote}. Verify today's mistri/labor output.` });
  }
  if (/tree\s*cut/i.test(allText)) {
    watchOuts.push({ source: 'AI Advice', text: 'Tree cutting planned — ensure electric wire/neighbor clearance & safety PPE.' });
  }
  if (isTodayPlannedPour) {
    watchOuts.push({
      source: 'SOP',
      text: `Confirm ${/\brebar|saria\b/i.test(tomorrowText) ? 'rebar completion/cover blocks, ' : ''}75%+ water tank, calibrated bucket/mixer/vibrator, tripal protection & PPE before starting ${elementInfo.elementLabel} dhalan.`,
    });
  }
  if (
    elementInfo.elementType !== 'Column/Beam' &&
    /\b(column|columns)\b/i.test(`${todayPlanText} ${completedText}`) &&
    /\b(deshutter|de-shutter|jute|gunny|curing|cure)\b/i.test(`${todayPlanText} ${completedText}`)
  ) {
    watchOuts.push({
      source: 'SOP',
      text: 'Continue 10-day wet jute/gunny-bag curing on de-shuttered columns (CURING-COL).',
    });
  }
  if (isTodayMissing) {
    watchOuts.push({ source: 'SOP', text: `Today's (${digest.snapshotDate}) DSR missing — remind ${project.engineer || 'engineer'} to submit by 5 PM.` });
  }
  if (plan.nextChecks[0]) {
    watchOuts.push({ source: 'SOP', text: plan.nextChecks[0] });
  }

  const suggestedActions: ErpSiteSuggestedAction[] = [];
  if (concreteDetected.detected) {
    suggestedActions.push({
      type: 'timer',
      title: isTodayPlannedPour
        ? `Schedule ${elementInfo.elementLabel} curing timer (today)`
        : `Start curing timer: ${concreteDetected.elementLabel || 'Concrete element'}`,
      elementType: concreteDetected.elementType || 'Column/Beam',
      elementLabel: concreteDetected.elementLabel || 'Column/Beam',
      castDate: concreteDetected.estimatedCastDate || digest.snapshotDate,
      reason: concreteDetected.summary,
    });
  }
  if (latest?.problems) {
    suggestedActions.push({
      type: 'blocker',
      title: trimAtWordBoundary(latest.problems, 110),
      blockerCategory: plan.blockerCategory || 'General',
      reason: `Reported in ${latest.date} DSR`,
    });
  }
  if (isTodayMissing) {
    suggestedActions.push({
      type: 'note',
      title: `Verify ${project.name} status & collect ${digest.snapshotDate} DSR`,
      reason: lastDate ? `Last DSR: ${lastDate} (${daysAgo}d ago)` : 'No DSR found yet',
    });
  }

  return {
    project: project.name,
    siteId,
    engineer: project.engineer,
    location: project.location,
    analyzedAt: new Date().toISOString(),
    modelUsed: 'deterministic',
    sourceReportDates: history.map((h) => h.date),
    latestReportDate: lastDate,
    daysSinceLastReport: daysAgo,
    isTodayDsrMissing: isTodayMissing,
    shiftedInterpretation,
    headline: concreteDetected.detected
      ? isTodayPlannedPour
        ? `TODAY: ${elementInfo.elementLabel} concrete pour (dhalan) — pre-pour checks & curing plan`
        : `Verify ${concreteDetected.elementLabel} & curing`
      : plan.stageSummary,
    priorityTag,
    stageSummary: plan.stageSummary,
    matchedSopCodes: Array.from(new Set([...elementInfo.sopCodes.filter(() => hasConcrete), ...plan.matchedSopCodes])).slice(0, 5),
    concreteDetected,
    materialCheck,
    checklist,
    watchOuts: watchOuts.slice(0, 4),
    engineerDirective: plan.engineerDirective,
    suggestedActions: suggestedActions.slice(0, 3),
  };
}

export function sanitizeSiteAnalysis(
  parsed: Record<string, unknown>,
  fallback: ErpSiteAnalysis,
  modelUsed: string
): ErpSiteAnalysis {
  const priorityTag = VALID_DISPATCH_PRIORITIES.has(parsed.priorityTag as ErpDispatchPriority)
    ? (parsed.priorityTag as ErpDispatchPriority)
    : fallback.priorityTag;

  const rawConcrete =
    parsed.concreteDetected && typeof parsed.concreteDetected === 'object'
      ? (parsed.concreteDetected as Record<string, unknown>)
      : null;
  const concreteDetected: ErpSiteConcreteDetected = rawConcrete
    ? {
        detected: Boolean(rawConcrete.detected),
        ...(VALID_ELEMENT_TYPES.has(rawConcrete.elementType as NonNullable<ErpSiteConcreteDetected['elementType']>)
          ? { elementType: rawConcrete.elementType as ErpSiteConcreteDetected['elementType'] }
          : {}),
        ...(typeof rawConcrete.elementLabel === 'string' && rawConcrete.elementLabel.trim()
          ? { elementLabel: rawConcrete.elementLabel.trim().slice(0, 80) }
          : {}),
        ...(typeof rawConcrete.estimatedCastDate === 'string' &&
        /^\d{4}-\d{2}-\d{2}$/.test(rawConcrete.estimatedCastDate.trim())
          ? { estimatedCastDate: rawConcrete.estimatedCastDate.trim() }
          : fallback.latestReportDate
            ? { estimatedCastDate: fallback.latestReportDate }
            : {}),
        summary:
          typeof rawConcrete.summary === 'string'
            ? trimAtWordBoundary(rawConcrete.summary, 600)
            : '',
      }
    : fallback.concreteDetected;

  const rawMat =
    parsed.materialCheck && typeof parsed.materialCheck === 'object'
      ? (parsed.materialCheck as Record<string, unknown>)
      : null;
  const matStatus =
    rawMat &&
    (rawMat.status === 'Sufficient' ||
      rawMat.status === 'Tight' ||
      rawMat.status === 'Shortage' ||
      rawMat.status === 'Unknown')
      ? rawMat.status
      : fallback.materialCheck.status;
  const materialCheck: ErpSiteMaterialCheck = rawMat
    ? {
        status: matStatus,
        summary:
          typeof rawMat.summary === 'string' && rawMat.summary.trim()
            ? trimAtWordBoundary(rawMat.summary, 600)
            : fallback.materialCheck.summary,
        keyQuantities: sanitizeStringArray(rawMat.keyQuantities, 12, 120),
      }
    : fallback.materialCheck;

  const checklist: ErpSiteAnalysisChecklistItem[] = [];
  if (Array.isArray(parsed.checklist)) {
    for (const entry of parsed.checklist.slice(0, 10)) {
      if (!entry || typeof entry !== 'object') continue;
      const o = entry as Record<string, unknown>;
      const text = typeof o.text === 'string' ? trimAtWordBoundary(o.text, 500) : '';
      if (!text) continue;
      checklist.push({
        source: o.source === 'SOP' ? 'SOP' : 'AI Advice',
        ...(typeof o.sopCode === 'string' && o.sopCode.trim()
          ? { sopCode: o.sopCode.trim().slice(0, 24) }
          : {}),
        text,
      });
    }
  }

  const watchOuts: ErpSiteAnalysisWatchOut[] = [];
  if (Array.isArray(parsed.watchOuts)) {
    for (const entry of parsed.watchOuts.slice(0, 8)) {
      if (!entry || typeof entry !== 'object') continue;
      const o = entry as Record<string, unknown>;
      const text = typeof o.text === 'string' ? trimAtWordBoundary(o.text, 500) : '';
      if (!text) continue;
      watchOuts.push({
        source: o.source === 'SOP' ? 'SOP' : 'AI Advice',
        text,
      });
    }
  }

  const suggestedActions: ErpSiteSuggestedAction[] = [];
  if (Array.isArray(parsed.suggestedActions)) {
    for (const entry of parsed.suggestedActions.slice(0, 6)) {
      if (!entry || typeof entry !== 'object') continue;
      const o = entry as Record<string, unknown>;
      const type =
        o.type === 'timer' || o.type === 'blocker' || o.type === 'note' ? o.type : 'note';
      const title = typeof o.title === 'string' ? trimAtWordBoundary(o.title, 180) : '';
      if (!title) continue;
      suggestedActions.push({
        type,
        title,
        ...(typeof o.reason === 'string' && o.reason.trim()
          ? { reason: trimAtWordBoundary(o.reason, 400) }
          : {}),
        ...(VALID_BLOCKER_CATEGORIES.has(o.blockerCategory as NonNullable<ErpSiteSuggestedAction['blockerCategory']>)
          ? { blockerCategory: o.blockerCategory as ErpSiteSuggestedAction['blockerCategory'] }
          : {}),
        ...(VALID_ELEMENT_TYPES.has(o.elementType as NonNullable<ErpSiteSuggestedAction['elementType']>)
          ? { elementType: o.elementType as ErpSiteSuggestedAction['elementType'] }
          : {}),
        ...(typeof o.elementLabel === 'string' && o.elementLabel.trim()
          ? { elementLabel: trimAtWordBoundary(o.elementLabel, 100) }
          : {}),
        ...(typeof o.castDate === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(o.castDate.trim())
          ? { castDate: o.castDate.trim() }
          : {}),
      });
    }
  }

  return {
    ...fallback,
    analyzedAt: new Date().toISOString(),
    modelUsed,
    shiftedInterpretation:
      typeof parsed.shiftedInterpretation === 'string' && parsed.shiftedInterpretation.trim()
        ? trimAtWordBoundary(parsed.shiftedInterpretation, 1600)
        : fallback.shiftedInterpretation,
    headline:
      typeof parsed.headline === 'string' && parsed.headline.trim()
        ? trimAtWordBoundary(parsed.headline, 200)
        : fallback.headline,
    priorityTag,
    stageSummary:
      typeof parsed.stageSummary === 'string' && parsed.stageSummary.trim()
        ? trimAtWordBoundary(parsed.stageSummary, 300)
        : fallback.stageSummary,
    matchedSopCodes:
      sanitizeStringArray(parsed.matchedSopCodes, 8, 28).length > 0
        ? sanitizeStringArray(parsed.matchedSopCodes, 8, 28)
        : fallback.matchedSopCodes,
    concreteDetected,
    materialCheck,
    checklist: checklist.length > 0 ? checklist : fallback.checklist,
    watchOuts: watchOuts.length > 0 ? watchOuts : fallback.watchOuts,
    engineerDirective:
      typeof parsed.engineerDirective === 'string' && parsed.engineerDirective.trim()
        ? trimAtWordBoundary(parsed.engineerDirective, 1000)
        : fallback.engineerDirective,
    suggestedActions: suggestedActions.length > 0 ? suggestedActions : fallback.suggestedActions,
  };
}

function buildSitePlanFromAnalysis(analysis: ErpSiteAnalysis): ErpSitePlan {
  const firstAction = analysis.suggestedActions[0];
  return {
    id: `sp-ai-${normalizeNameForMatch(analysis.project).slice(0, 16) || 'x'}`,
    project: analysis.project,
    siteId: analysis.siteId,
    engineer: analysis.engineer,
    lastReportDate: analysis.latestReportDate || '',
    daysSinceLastReport: analysis.daysSinceLastReport,
    stageSummary: analysis.stageSummary,
    matchedSopCodes: analysis.matchedSopCodes,
    actionPlan: analysis.checklist.map((c) => `[${c.source}${c.sopCode ? ` ${c.sopCode}` : ''}] ${c.text}`),
    engineerDirective: analysis.engineerDirective,
    nextChecks: analysis.watchOuts.map((w) => `[${w.source}] ${w.text}`),
    suggestedActionType: firstAction?.type || 'note',
    suggestedTitle: firstAction?.title || analysis.headline,
    ...(firstAction?.blockerCategory ? { blockerCategory: firstAction.blockerCategory } : {}),
    ...(analysis.concreteDetected.detected && analysis.concreteDetected.elementType
      ? { suggestedElementType: analysis.concreteDetected.elementType }
      : firstAction?.elementType
        ? { suggestedElementType: firstAction.elementType }
        : {}),
    ...(analysis.concreteDetected.detected && analysis.concreteDetected.elementLabel
      ? { suggestedElementLabel: analysis.concreteDetected.elementLabel }
      : firstAction?.elementLabel
        ? { suggestedElementLabel: firstAction.elementLabel }
        : {}),
    ...(analysis.concreteDetected.detected && analysis.concreteDetected.estimatedCastDate
      ? { suggestedCastDate: analysis.concreteDetected.estimatedCastDate }
      : firstAction?.castDate
        ? { suggestedCastDate: firstAction.castDate }
        : {}),
  };
}

export async function handleErpSyncRequest(params: {
  headers: Record<string, string | string[] | undefined>;
  clientIp?: string;
  manualPins?: unknown;
  action?: string;
  snapshotId?: string;
  projectName?: string;
  slotHint?: number;
  siteAnalyses?: unknown;
}): Promise<AiHandlerResult> {
  const {
    headers,
    clientIp = 'unknown',
    manualPins: rawManualPins,
    action = 'sync',
    snapshotId,
    projectName,
    slotHint,
    siteAnalyses: rawClientAnalyses,
  } = params;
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
    const maxPerMin =
      action === 'analyze-site' ? 60 : action === 'finalize-dispatch' ? 15 : 8;
    const rateBucket = action === 'analyze-site' ? 'erp-site' : 'erp-sync';
    const rate = checkRateLimit(
      `${rateBucket}:${caller.rateKey ?? clientIp}`,
      Date.now(),
      maxPerMin,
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
          error: `Please wait ${rate.retryAfterSec}s before running another ERP sync request.`,
        },
      };
    }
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

  // Action: analyze-site (dedicated 1-site deep prompt over last 3 full DSRs)
  if (action === 'analyze-site') {
    if (!snapshotId || !projectName) {
      return {
        status: 400,
        headers: { 'Cache-Control': 'no-store' },
        body: { error: 'snapshotId and projectName are required for analyze-site.' },
      };
    }
    return await handleErpAnalyzeSingleSite({
      sb,
      snapshotId,
      projectName,
      slotHint,
    });
  }

  // Action: finalize-dispatch (lightweight synthesis across all completed per-site analyses)
  if (action === 'finalize-dispatch') {
    if (!snapshotId) {
      return {
        status: 400,
        headers: { 'Cache-Control': 'no-store' },
        body: { error: 'snapshotId is required for finalize-dispatch.' },
      };
    }
    return await handleErpFinalizeDispatch({
      sb,
      snapshotId,
      rawManualPins,
      rawClientAnalyses,
    });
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

  // Action: fetch (fast read-only ERP fetch + lossless 3-report history + deterministic baseline; browser then runs per-site queue)
  if (action === 'fetch') {
    return await handleErpFetchOnly({ sb, erpConfig, rawManualPins });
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

  // Step C: Build compact digest (all 14-15+ sites + diagnostics + merged auto/manual pins)
  const digest = buildCompactErpDigest(rawPayloads);
  digest.pmCrossCheck = pmContext.summary;
  const manualPins = sanitizeManualPins(rawManualPins);
  const pinnedAppointments = extractAutoPinnedAppointments(
    digest,
    pmContext.recentWhatsappMessages,
    manualPins
  );
  digest.pinnedAppointments = pinnedAppointments;

  // Step D: Call existing Gemini key rotation / timeout + auto-fallback helper
  const fallback = buildFallbackErpInsights(digest, undefined, pmContext.sites, pinnedAppointments);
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
    const fb = buildFallbackErpInsights(digest, aiWarning, pmContext.sites, pinnedAppointments);
    summaryMarkdown = fb.summary_markdown;
    actionItems = fb.action_items;
    pmBriefing = fb.pmBriefing;
  } else if (remainingForAi < MIN_RETRY_BUDGET_MS + 1_000) {
    aiWarning = 'ERP fetch consumed most of the time budget; saved deterministic ERP summary.';
    const fb = buildFallbackErpInsights(digest, aiWarning, pmContext.sites, pinnedAppointments);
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

      // Group active sites by engineer and by location cluster so Gemini routes all 14-15+ sites accurately
      const projectsByEngineer: Record<string, Array<{ name: string; code: string; location: string; cluster: string }>> = {};
      for (const p of digest.activeProjects) {
        const eng = p.engineer.trim() || 'Unassigned';
        if (!projectsByEngineer[eng]) projectsByEngineer[eng] = [];
        projectsByEngineer[eng].push({
          name: p.name,
          code: p.code,
          location: p.location,
          cluster: normalizeLocationCluster(p.location, p.name),
        });
      }

      // Deduplicated compact summary sent to Gemini (omits fields already passed above so input stays fast & small)
      const promptDigestSummary = {
        snapshotDate: digest.snapshotDate,
        metrics: digest.metrics,
        missingTodayCount: (digest.missingTodayReports ?? []).length,
        awaitingPmRecords: digest.awaitingPmRecords.slice(0, 12).map((r) => ({
          ref: r.reference,
          project: r.project,
          status: r.status,
          reason: r.approvalReason,
          by: r.requestedBy,
        })),
        lowStockMaterials: digest.lowStockMaterials.slice(0, 12).map((m) => ({
          name: m.name,
          total: m.total,
          min: m.minimum,
          unit: m.unit,
          sites: m.affectedSites.slice(0, 4),
        })),
        transfersWaiting: digest.metrics.transfersWaiting,
        notifications: digest.notifications.slice(0, 8).map((n) => ({
          project: n.project,
          title: n.title,
          priority: n.priority,
        })),
        sentBackWeeklyReports: digest.sentBackWeeklyReports.slice(0, 6),
        pendingVerifications: digest.pendingVerifications.slice(0, 6),
        pendingLeaves: digest.pendingLeaves.slice(0, 6),
        attendanceToday: digest.attendanceToday,
        sevenDayTrends: (digest.sevenDayTrends ?? []).slice(0, 12).map((t) => ({
          project: t.project,
          reportCount7d: t.reportCount7d,
          problemDays7d: t.problemDays7d,
        })),
      };

      // Compact lastSiteReports (all 14-15+ active sites, stripped of verbose empty fields)
      const compactLastReports = (digest.lastSiteReports ?? []).map((r) => ({
        project: r.project,
        loc: r.location || '',
        eng: r.engineer,
        date: r.lastReportDate,
        daysAgo: r.daysSinceLastReport,
        todayMissing: Boolean(r.isTodayMissing),
        status: r.status,
        ...(r.manpowerNote ? { manpower: r.manpowerNote } : {}),
        ...(r.workItems.length > 0 ? { work: r.workItems.slice(0, 4) } : {}),
        ...(r.requirementItems.length > 0 ? { req: r.requirementItems.slice(0, 4) } : {}),
        ...(r.problems ? { problems: r.problems } : {}),
        ...(r.decisions ? { decisions: r.decisions } : {}),
      }));

      const promptInput = [
        `SNAPSHOT_DATE: ${digest.snapshotDate}`,
        `ACTIVE_PROJECTS_BY_ENGINEER_JSON:\n${JSON.stringify(projectsByEngineer)}`,
        `PINNED_APPOINTMENTS_JSON:\n${JSON.stringify(pinnedAppointments)}`,
        `LAST_SITE_REPORTS_JSON:\n${JSON.stringify(compactLastReports)}`,
        `ERP_SUMMARY_DIGEST_JSON:\n${JSON.stringify(promptDigestSummary)}`,
        `JCG_SOP_REFERENCE:\n${buildJcgSopReferenceText()}`,
        `PM_COMMAND_SITES_JSON:\n${JSON.stringify(pmContext.sites)}`,
        `PM_OPEN_BLOCKERS_JSON:\n${JSON.stringify(pmContext.openBlockers.slice(0, 15))}`,
        `PM_ACTIVE_CURING_TIMERS_JSON:\n${JSON.stringify(pmContext.activeCuringTimers.slice(0, 15))}`,
        `PM_RECENT_WHATSAPP_JSON:\n${JSON.stringify(pmContext.recentWhatsappMessages.slice(0, 15))}`,
      ].join('\n\n');

      const aiBudgetMs = Math.max(MIN_RETRY_BUDGET_MS + 1_000, syncDeadline - Date.now() - 2_000);
      console.info(
        `[erp-sync] Starting AI briefing (${model}): prompt=${promptInput.length} chars, sites=${digest.activeProjects.length}, lastReports=${compactLastReports.length}, budget=${aiBudgetMs}ms`
      );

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
        totalTimeoutMs: aiBudgetMs,
        sameModelPerAttemptTimeoutMs: 28_000,
        fallbackReserveMs: 22_000,
        fallbackPerAttemptTimeoutMs: 20_000,
        coolDownOnlyKeyErrors: true,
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
        pmBriefing = sanitizePmBriefing(
          parsed,
          digest,
          fallback.pmBriefing,
          pmContext.sites,
          pinnedAppointments
        );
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
      const fb = buildFallbackErpInsights(digest, aiWarning, pmContext.sites, pinnedAppointments);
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

    // Non-fatal auto-sync into Hybrid RAG (erp source_type)
    let ragIndexedCount = 0;
    let ragEmbeddedCount = 0;
    let ragSchemaReady = true;
    try {
      const keyState = await getWorkingAiKeyStateFromDb(sb, apiKeys.length);
      const ragChunks = buildAllErpSnapshotRagChunks(
        rawDigestToStore,
        digest.snapshotDate,
        pmContext.sites
      );
      const ragRes = await upsertKnowledgeChunks({
        sb,
        chunks: ragChunks,
        failover: {
          keys: apiKeys,
          dbActiveIndex: keyState.activeIndex,
          dbCooldowns: keyState.cooldowns,
          deadlineMs: Date.now() + 8_000,
          maxAttempts: Math.min(2, apiKeys.length),
          trackCooldowns: false,
        },
      });
      ragIndexedCount = ragRes.upserted;
      ragEmbeddedCount = ragRes.embedded;
      ragSchemaReady = ragRes.schemaReady;
    } catch {
      // Non-fatal: snapshot already saved
    }

    return {
      status: 200,
      headers: { 'Cache-Control': 'no-store' },
      body: {
        schemaReady: true,
        snapshot: insertRes.data,
        ragIndexedCount,
        ragEmbeddedCount,
        ragSchemaReady,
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

const SNAPSHOT_SELECT_COLS =
  'id, snapshot_date, created_at, summary_markdown, metrics, action_items, raw_digest';

function filterPmContextForProject(
  pmContext: PmCrossCheckContext,
  projectName: string,
  siteId: string
): {
  openBlockers: PmCrossCheckContext['openBlockers'];
  activeCuringTimers: PmCrossCheckContext['activeCuringTimers'];
  recentWhatsappMessages: PmCrossCheckContext['recentWhatsappMessages'];
} {
  const normProj = normalizeNameForMatch(projectName);
  const tokens = normProj.split(' ').filter((t) => t.length >= 4);
  const matchesSite = (siteLabel: string, textFallback = ''): boolean => {
    const normLabel = normalizeNameForMatch(siteLabel);
    if (siteId && siteLabel === siteId) return true;
    if (normLabel && (normLabel === normProj || normProj.includes(normLabel) || (normLabel.length >= 4 && normLabel.includes(normProj)))) {
      return true;
    }
    const hay = `${normLabel} ${normalizeNameForMatch(textFallback)}`;
    return tokens.some((tok) => hay.includes(tok));
  };

  return {
    openBlockers: pmContext.openBlockers.filter((b) => matchesSite(b.site, b.title)).slice(0, 8),
    activeCuringTimers: pmContext.activeCuringTimers
      .filter((t) => matchesSite(t.site, t.elementLabel))
      .slice(0, 8),
    recentWhatsappMessages: pmContext.recentWhatsappMessages
      .filter((w) => matchesSite(w.site || w.group, w.summary))
      .slice(0, 8),
  };
}

function buildEnrichedSitePlansFromAnalyses(
  digest: ErpCompactDigest,
  pmSites: PmSiteRef[]
): ErpSitePlan[] {
  const analyses = digest.siteAnalyses ?? {};
  const analysisByNorm = new Map(
    Object.entries(analyses).map(([k, v]) => [normalizeNameForMatch(k), v])
  );
  const lastReportByNorm = new Map(
    (digest.lastSiteReports ?? []).map((r) => [normalizeNameForMatch(r.project), r])
  );

  const plans: ErpSitePlan[] = [];
  const seen = new Set<string>();

  for (const proj of digest.activeProjects) {
    const norm = normalizeNameForMatch(proj.name);
    seen.add(norm);
    const analysis = analysisByNorm.get(norm);
    if (analysis) {
      plans.push(buildSitePlanFromAnalysis(analysis));
      continue;
    }
    const rep = lastReportByNorm.get(norm);
    if (rep) {
      plans.push(inferSopGuidanceFromReport(rep, digest, pmSites));
    }
  }

  for (const [norm, analysis] of analysisByNorm.entries()) {
    if (!seen.has(norm)) {
      plans.push(buildSitePlanFromAnalysis(analysis));
    }
  }

  return plans.slice(0, 25);
}

function enrichRedFlagsFromSiteAnalyses(
  baseFlags: ErpRedFlag[],
  analyses: Record<string, ErpSiteAnalysis>,
  snapshotDate: string
): ErpRedFlag[] {
  const out: ErpRedFlag[] = [...baseFlags];
  const existingKeys = new Set(
    baseFlags.map((f) => `${normalizeNameForMatch(f.project)}::${f.category}`)
  );

  for (const analysis of Object.values(analyses)) {
    const norm = normalizeNameForMatch(analysis.project);
    if (analysis.concreteDetected.detected) {
      const key = `${norm}::Quality / Curing`;
      if (!existingKeys.has(key)) {
        existingKeys.add(key);
        out.unshift({
          id: `rf-pour-${norm.slice(0, 14) || 'x'}`,
          severity: 'High',
          category: 'Quality / Curing',
          project: analysis.project,
          siteId: analysis.siteId,
          engineer: analysis.engineer,
          title: `Concrete pour check & curing: ${analysis.concreteDetected.elementLabel || 'Element'}`,
          evidence: analysis.concreteDetected.summary || analysis.shiftedInterpretation,
          assumption: 'Confirm completion, inspect honeycombing/plumb, and start curing timer.',
          suggestedActionType: 'timer',
          suggestedTitle: `Start curing timer: ${analysis.concreteDetected.elementLabel || analysis.project}`,
          suggestedElementType: analysis.concreteDetected.elementType || 'Column/Beam',
          suggestedElementLabel: analysis.concreteDetected.elementLabel || 'Column/Beam',
          suggestedCastDate:
            analysis.concreteDetected.estimatedCastDate || analysis.latestReportDate || snapshotDate,
        });
      }
    }

    if (analysis.materialCheck.status === 'Shortage' || analysis.materialCheck.status === 'Tight') {
      const key = `${norm}::Material Risk`;
      if (!existingKeys.has(key)) {
        existingKeys.add(key);
        out.push({
          id: `rf-mat-${norm.slice(0, 14) || 'x'}`,
          severity: analysis.materialCheck.status === 'Shortage' ? 'Critical' : 'Medium',
          category: 'Material Risk',
          project: analysis.project,
          siteId: analysis.siteId,
          engineer: analysis.engineer,
          title: `Stock ${analysis.materialCheck.status.toLowerCase()}: ${analysis.project}`,
          evidence: analysis.materialCheck.summary,
          assumption: 'Replenish or confirm transfer before planned work halts.',
          suggestedActionType: 'blocker',
          suggestedTitle: `Verify/order material for ${analysis.project}`,
          blockerCategory: 'Material',
        });
      }
    }
  }

  const rank: Record<ErpRedFlagSeverity, number> = {
    Critical: 0,
    High: 1,
    Medium: 2,
    Low: 3,
  };
  return out.sort((a, b) => rank[a.severity] - rank[b.severity]).slice(0, 16);
}

async function fetchSnapshotRowById(
  sb: SupabaseClient,
  snapshotId: string
): Promise<{ row: ErpSnapshotRow | null; error?: string; status?: number }> {
  const cleanId = snapshotId.trim();
  if (!cleanId || cleanId.length > 80) {
    return { row: null, status: 400, error: 'Invalid snapshotId.' };
  }
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), ERP_DB_QUERY_TIMEOUT_MS);
  try {
    const res = await sb
      .from('erp_daily_snapshots')
      .select(SNAPSHOT_SELECT_COLS)
      .eq('id', cleanId)
      .abortSignal(controller.signal)
      .maybeSingle();
    if (res.error) {
      if (isMissingErpTableError(res.error)) {
        return {
          row: null,
          status: 503,
          error:
            'Table erp_daily_snapshots is missing. Run supabase/migrations/erp_insights.sql in Supabase SQL Editor first.',
        };
      }
      return { row: null, status: 502, error: 'Failed to load ERP snapshot from Supabase.' };
    }
    if (!res.data) {
      return { row: null, status: 404, error: 'ERP snapshot not found.' };
    }
    return { row: res.data as unknown as ErpSnapshotRow };
  } catch (err) {
    const isAbort = err instanceof Error && err.name === 'AbortError';
    return {
      row: null,
      status: isAbort ? 504 : 502,
      error: isAbort
        ? 'Timed out reading ERP snapshot from Supabase.'
        : 'Unable to read ERP snapshot.',
    };
  } finally {
    clearTimeout(timer);
  }
}

async function handleErpFetchOnly(params: {
  sb: SupabaseClient;
  erpConfig: NonNullable<ReturnType<typeof getErpConfigFromEnv>>;
  rawManualPins: unknown;
}): Promise<AiHandlerResult> {
  const { sb, erpConfig, rawManualPins } = params;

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

  const digest = buildCompactErpDigest(rawPayloads);
  digest.pmCrossCheck = pmContext.summary;
  const manualPins = sanitizeManualPins(rawManualPins);
  const pinnedAppointments = extractAutoPinnedAppointments(
    digest,
    pmContext.recentWhatsappMessages,
    manualPins
  );
  digest.pinnedAppointments = pinnedAppointments;
  digest.siteAnalyses = {};

  const fallback = buildFallbackErpInsights(digest, undefined, pmContext.sites, pinnedAppointments);
  const rawDigestToStore: ErpCompactDigest = {
    ...digest,
    pmBriefing: fallback.pmBriefing,
  };

  const controller = new AbortController();
  const dbTimer = setTimeout(() => controller.abort(), ERP_DB_QUERY_TIMEOUT_MS);
  try {
    const insertRes = await sb
      .from('erp_daily_snapshots')
      .insert({
        snapshot_date: digest.snapshotDate,
        summary_markdown: fallback.summary_markdown,
        metrics: digest.metrics,
        action_items: fallback.action_items,
        raw_digest: rawDigestToStore,
      })
      .select(SNAPSHOT_SELECT_COLS)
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
        body: { error: 'Failed to save ERP snapshot into Supabase.' },
      };
    }

    const siteNames = digest.activeProjects.map((p) => p.name);
    return {
      status: 200,
      headers: { 'Cache-Control': 'no-store' },
      body: {
        schemaReady: true,
        snapshot: insertRes.data,
        totalSites: siteNames.length,
        siteNames,
        keyPoolSize: parseGeminiApiKeys().length,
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

async function handleErpAnalyzeSingleSite(params: {
  sb: SupabaseClient;
  snapshotId: string;
  projectName: string;
  slotHint?: number;
}): Promise<AiHandlerResult> {
  const { sb, snapshotId, projectName, slotHint } = params;
  const loaded = await fetchSnapshotRowById(sb, snapshotId);
  if (!loaded.row) {
    return {
      status: loaded.status ?? 404,
      headers: { 'Cache-Control': 'no-store' },
      body: { error: loaded.error ?? 'ERP snapshot not found.' },
    };
  }

  const digest = loaded.row.raw_digest;
  const targetNorm = normalizeNameForMatch(projectName);
  const project: ErpDigestProject | undefined = digest.activeProjects.find(
    (p) => normalizeNameForMatch(p.name) === targetNorm
  );
  if (!project) {
    return {
      status: 404,
      headers: { 'Cache-Control': 'no-store' },
      body: { error: `Project "${projectName}" was not found in snapshot.` },
    };
  }

  // Gather last 3 full DSRs for this site (fall back to lastSiteReports single entry if legacy snapshot)
  const historyMap = digest.siteReportHistories ?? {};
  const matchedHistKey =
    Object.keys(historyMap).find((k) => normalizeNameForMatch(k) === targetNorm) ?? '';
  let siteHistory: ErpSiteReportEntry[] = matchedHistKey ? historyMap[matchedHistKey] ?? [] : [];
  if (siteHistory.length === 0) {
    const single = (digest.lastSiteReports ?? []).find(
      (r) => normalizeNameForMatch(r.project) === targetNorm
    );
    if (single) {
      siteHistory = [
        {
          id: `legacy-${targetNorm.slice(0, 12)}`,
          date: single.lastReportDate,
          daysSinceSnapshot: single.daysSinceLastReport ?? 0,
          status: single.status,
          weather: single.weather,
          manpowerNote: single.manpowerNote,
          ...(single.manpower ? { manpower: single.manpower } : {}),
          workCompleted: single.workItems ?? [],
          workPlanToday: single.workPlanToday ?? [],
          workPlanTomorrow: single.workPlanTomorrow ?? [],
          materialStock: single.materialStock ?? [],
          receivedItems: single.receivedItems ?? [],
          consumedItems: single.consumedItems ?? [],
          receivedSummary: single.receivedSummary ?? '',
          consumedSummary: single.consumedSummary ?? '',
          requirementItems: single.requirementItems ?? [],
          problems: single.problems ?? '',
          decisions: single.decisions ?? '',
          reviewNote: single.reviewNote ?? '',
          rawFallbackText: single.rawFallbackText ?? '',
        },
      ];
    }
  }

  const pmContext = await loadPmCrossCheckContext(sb);
  const fallback = buildDeterministicSiteAnalysis(project, siteHistory, digest, pmContext.sites);
  const sitePmContext = filterPmContextForProject(pmContext, project.name, fallback.siteId);

  let siteAnalysis: ErpSiteAnalysis = fallback;
  let modelUsed = 'deterministic';
  let slotIndex = 0;
  let aiWarning: string | undefined;

  const apiKeys = parseGeminiApiKeys();
  if (apiKeys.length === 0) {
    aiWarning = 'GEMINI_API_KEY is not configured; used deterministic SOP analysis.';
  } else {
    try {
      const [{ settings: appSettings }, keyState] = await Promise.all([
        loadServerAppSettings(sb),
        getWorkingAiKeyStateFromDb(sb, apiKeys.length),
      ]);
      const model = resolveCostEfficientModel(appSettings.model || process.env.AI_MODEL);
      const startIndex =
        typeof slotHint === 'number' && Number.isFinite(slotHint)
          ? Math.abs(Math.floor(slotHint)) % apiKeys.length
          : keyState.activeIndex;
      slotIndex = startIndex;

      const promptInput = [
        `TODAY_DATE: ${digest.snapshotDate}`,
        `PROJECT: ${JSON.stringify({
          name: project.name,
          code: project.code,
          location: project.location,
          engineer: project.engineer,
          targetDate: project.targetDate,
        })}`,
        `SITE_REPORTS_LAST_3_JSON:\n${JSON.stringify(siteHistory.slice(0, 3))}`,
        `JCG_SOP_REFERENCE:\n${buildJcgSopReferenceText()}`,
        `PM_COMMAND_SITE_CONTEXT:\n${JSON.stringify(sitePmContext)}`,
      ].join('\n\n');

      const {
        result: interaction,
        modelUsed: resolvedModel,
        slotIndex: resolvedSlotIndex,
      } = await executeWithModelFallback({
        primaryModel: model,
        keys: apiKeys,
        dbActiveIndex: startIndex,
        dbCooldowns: keyState.cooldowns,
        onWorkingIndexChange: (newIdx, cooldowns) => {
          if (typeof slotHint !== 'number') {
            return persistWorkingAiKeyIndexNonBlocking(sb, newIdx, apiKeys.length, cooldowns);
          }
          return Promise.resolve();
        },
        onCooldownChange: (cooldowns, curIdx) =>
          persistWorkingAiKeyIndexNonBlocking(sb, curIdx, apiKeys.length, cooldowns),
        totalTimeoutMs: 45_000,
        sameModelPerAttemptTimeoutMs: 24_000,
        fallbackReserveMs: 14_000,
        fallbackPerAttemptTimeoutMs: 14_000,
        coolDownOnlyKeyErrors: true,
        label: `erp-site:${project.code || project.name.slice(0, 12)}`,
        run: (ai, signal, meta) => {
          const generationConfig = getGenerationConfigForModel(meta.model);
          return ai.interactions.create(
            {
              model: meta.model,
              input: promptInput,
              system_instruction: PER_SITE_SYSTEM_INSTRUCTION,
              ...(generationConfig ? { generation_config: generationConfig } : {}),
              response_format: {
                type: 'text',
                mime_type: 'application/json',
                schema: PER_SITE_ANALYSIS_JSON_SCHEMA as unknown as Record<string, unknown>,
              },
              store: false,
            },
            buildGeminiInteractionRequestOptions(signal, meta.attemptTimeoutMs)
          );
        },
      });

      modelUsed = resolvedModel;
      slotIndex = resolvedSlotIndex;

      const rawText = interaction.output_text?.trim();
      if (rawText) {
        const parsed = JSON.parse(rawText) as Record<string, unknown>;
        siteAnalysis = sanitizeSiteAnalysis(parsed, fallback, resolvedModel);
      } else {
        aiWarning = `Empty AI response for ${project.name}; saved deterministic SOP analysis.`;
      }
    } catch (err) {
      aiWarning =
        err instanceof GeminiKeyPoolExhaustedError
          ? err.message
          : err instanceof Error
            ? redactPotentialApiKeys(err.message).slice(0, 180)
            : `AI unavailable for ${project.name}; saved deterministic analysis.`;
    }
  }

  // Merge safely into fresh raw_digest (retry once if sibling parallel worker updated concurrently)
  for (let attempt = 0; attempt < 2; attempt++) {
    const fresh = await fetchSnapshotRowById(sb, snapshotId);
    if (!fresh.row) break;
    const freshDigest: ErpCompactDigest = { ...fresh.row.raw_digest };
    const nextAnalyses: Record<string, ErpSiteAnalysis> = {
      ...(freshDigest.siteAnalyses ?? {}),
      [project.name]: siteAnalysis,
    };
    freshDigest.siteAnalyses = nextAnalyses;

    if (freshDigest.pmBriefing) {
      const updatedPlan = buildSitePlanFromAnalysis(siteAnalysis);
      const existingPlans = freshDigest.pmBriefing.sitePlans ?? [];
      const idx = existingPlans.findIndex(
        (p) => normalizeNameForMatch(p.project) === targetNorm
      );
      const nextPlans = [...existingPlans];
      if (idx >= 0) nextPlans[idx] = updatedPlan;
      else nextPlans.push(updatedPlan);
      freshDigest.pmBriefing = {
        ...freshDigest.pmBriefing,
        sitePlans: nextPlans,
      };
    }

    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), ERP_DB_QUERY_TIMEOUT_MS);
    try {
      const upd = await sb
        .from('erp_daily_snapshots')
        .update({ raw_digest: freshDigest })
        .eq('id', snapshotId)
        .abortSignal(controller.signal);
      if (!upd.error) break;
    } finally {
      clearTimeout(timer);
    }
  }

  // Non-fatal single-site upsert into Hybrid RAG (erp source_type)
  let ragIndexedCount = 0;
  let ragSchemaReady = true;
  try {
    const ragKeyState = await getWorkingAiKeyStateFromDb(sb, apiKeys.length);
    const siteChunk = buildErpSiteRagChunk({
      snapshotDate: digest.snapshotDate,
      project,
      analysis: siteAnalysis,
      history: siteHistory,
      pmSites: pmContext.sites,
    });
    const ragRes = await upsertKnowledgeChunks({
      sb,
      chunks: [siteChunk],
      failover: {
        keys: apiKeys,
        dbActiveIndex: ragKeyState.activeIndex,
        dbCooldowns: ragKeyState.cooldowns,
        deadlineMs: Date.now() + 4_500,
        maxAttempts: Math.min(2, apiKeys.length),
        trackCooldowns: false,
      },
    });
    ragIndexedCount = ragRes.upserted;
    ragSchemaReady = ragRes.schemaReady;
  } catch {
    // Non-fatal: site analysis is already saved
  }

  return {
    status: 200,
    headers: { 'Cache-Control': 'no-store' },
    body: {
      ok: true,
      snapshotId,
      projectName: project.name,
      siteAnalysis,
      modelUsed,
      slotIndex,
      ragIndexedCount,
      ragSchemaReady,
      ...(aiWarning ? { aiWarning } : {}),
    },
  };
}

async function handleErpFinalizeDispatch(params: {
  sb: SupabaseClient;
  snapshotId: string;
  rawManualPins: unknown;
  rawClientAnalyses: unknown;
}): Promise<AiHandlerResult> {
  const { sb, snapshotId, rawManualPins, rawClientAnalyses } = params;
  const loaded = await fetchSnapshotRowById(sb, snapshotId);
  if (!loaded.row) {
    return {
      status: loaded.status ?? 404,
      headers: { 'Cache-Control': 'no-store' },
      body: { error: loaded.error ?? 'ERP snapshot not found.' },
    };
  }

  const pmContext = await loadPmCrossCheckContext(sb);
  const digest: ErpCompactDigest = { ...loaded.row.raw_digest };

  // Merge any client-passed analyses if newer (guard against parallel worker write race)
  const mergedAnalyses: Record<string, ErpSiteAnalysis> = {
    ...(digest.siteAnalyses ?? {}),
  };
  if (rawClientAnalyses && typeof rawClientAnalyses === 'object' && !Array.isArray(rawClientAnalyses)) {
    const activeByNorm = new Map(
      digest.activeProjects.map((p) => [normalizeNameForMatch(p.name), p])
    );
    for (const [k, val] of Object.entries(rawClientAnalyses as Record<string, unknown>)) {
      if (!val || typeof val !== 'object') continue;
      const proj = activeByNorm.get(normalizeNameForMatch(k));
      if (!proj) continue;
      const v = val as Record<string, unknown>;
      const existing = mergedAnalyses[proj.name];
      const incomingAt = typeof v.analyzedAt === 'string' ? v.analyzedAt : '';
      if (!existing || (incomingAt && incomingAt > existing.analyzedAt)) {
        const hist = digest.siteReportHistories?.[proj.name] ?? [];
        const fb = buildDeterministicSiteAnalysis(proj, hist, digest, pmContext.sites);
        mergedAnalyses[proj.name] = sanitizeSiteAnalysis(
          v,
          fb,
          typeof v.modelUsed === 'string' ? v.modelUsed : 'client-sync'
        );
      }
    }
  }
  digest.siteAnalyses = mergedAnalyses;

  const manualPins = sanitizeManualPins(rawManualPins);
  const pinnedAppointments = extractAutoPinnedAppointments(
    digest,
    pmContext.recentWhatsappMessages,
    manualPins
  );
  digest.pinnedAppointments = pinnedAppointments;

  // Build deterministic baseline enriched with per-site analyses
  const enrichedPlans = buildEnrichedSitePlansFromAnalyses(digest, pmContext.sites);
  const baseFallback = buildFallbackErpInsights(digest, undefined, pmContext.sites, pinnedAppointments);
  const enrichedDispatches = buildDeterministicEngineerDispatches(
    digest,
    enrichedPlans,
    pinnedAppointments,
    pmContext.sites
  );
  const enrichedRedFlags = enrichRedFlagsFromSiteAnalyses(
    baseFallback.pmBriefing.redFlags,
    mergedAnalyses,
    digest.snapshotDate
  );

  // Add shortage/tight material items from siteAnalyses into procurement list
  const extraProcItems: ErpProcurementItem[] = [];
  for (const a of Object.values(mergedAnalyses)) {
    if (a.materialCheck.status === 'Shortage' || a.materialCheck.status === 'Tight') {
      extraProcItems.push({
        item: a.materialCheck.keyQuantities[0] || 'Site materials',
        project: a.project,
        reason: a.materialCheck.summary,
        urgency: a.materialCheck.status === 'Shortage' ? 'Critical' : 'Medium',
      });
    }
  }
  const combinedProcItems = [
    ...baseFallback.pmBriefing.procurementList.urgentItems,
    ...extraProcItems.slice(0, 6),
  ].slice(0, 12);

  const enrichedDirectives = deriveEngineerDirectivesFromDispatches(
    enrichedDispatches,
    baseFallback.pmBriefing.engineerDirectives
  );
  const enrichedTomorrowPlan = buildTomorrowEngineerPlan({
    snapshotDate: digest.snapshotDate,
    digest,
    todayDispatches: enrichedDispatches,
    todayDirectives: enrichedDirectives,
  });

  const enrichedFallbackBriefing: ErpPmBriefing = {
    ...baseFallback.pmBriefing,
    sitePlans: enrichedPlans,
    engineerDispatches: enrichedDispatches,
    engineerDirectives: enrichedDirectives,
    tomorrowEngineerDispatches: enrichedTomorrowPlan.engineerDispatches,
    tomorrowEngineerDirectives: enrichedTomorrowPlan.engineerDirectives,
    redFlags: enrichedRedFlags,
    procurementList: {
      ...baseFallback.pmBriefing.procurementList,
      urgentItems: combinedProcItems,
    },
  };

  let summaryMarkdown = baseFallback.summary_markdown;
  let actionItems: ErpActionItem[] = baseFallback.action_items;
  let pmBriefing: ErpPmBriefing = enrichedFallbackBriefing;
  let modelUsed: string | undefined;
  let fallbackUsed = false;
  let aiWarning: string | undefined;

  const apiKeys = parseGeminiApiKeys();
  if (apiKeys.length === 0) {
    aiWarning = 'GEMINI_API_KEY is not configured; built schedule directly from per-site analyses.';
  } else {
    try {
      const [{ settings: appSettings }, keyState] = await Promise.all([
        loadServerAppSettings(sb),
        getWorkingAiKeyStateFromDb(sb, apiKeys.length),
      ]);
      const model = resolveCostEfficientModel(appSettings.model || process.env.AI_MODEL);

      const projectsByEngineer: Record<string, Array<{ name: string; location: string; cluster: string }>> = {};
      for (const p of digest.activeProjects) {
        const eng = p.engineer.trim() || 'Unassigned';
        if (!projectsByEngineer[eng]) projectsByEngineer[eng] = [];
        projectsByEngineer[eng].push({
          name: p.name,
          location: p.location,
          cluster: normalizeLocationCluster(p.location, p.name),
        });
      }

      // Lightweight synthesis input: ONLY compact analyzed site summaries (zero raw DSR dumps!)
      const compactAnalyzedSites = digest.activeProjects.map((p) => {
        const a = mergedAnalyses[p.name];
        if (!a) {
          return {
            project: p.name,
            eng: p.engineer,
            loc: p.location,
            analyzed: false,
            todayMissing: true,
          };
        }
        return {
          project: a.project,
          eng: a.engineer,
          loc: a.location,
          priority: a.priorityTag,
          lastDate: a.latestReportDate,
          daysAgo: a.daysSinceLastReport,
          todayMissing: a.isTodayDsrMissing,
          headline: a.headline,
          shifted: trimAtWordBoundary(a.shiftedInterpretation, 450),
          concrete: a.concreteDetected.detected ? a.concreteDetected.elementLabel || 'Yes' : 'No',
          stock: `${a.materialCheck.status}: ${trimAtWordBoundary(a.materialCheck.summary, 200)}`,
          sop: a.matchedSopCodes.slice(0, 5),
          topChecks: a.checklist
            .slice(0, 4)
            .map((c) => `[${c.source}] ${trimAtWordBoundary(c.text, 200)}`),
        };
      });

      const promptInput = [
        `SNAPSHOT_DATE: ${digest.snapshotDate}`,
        `ACTIVE_PROJECTS_BY_ENGINEER_JSON:\n${JSON.stringify(projectsByEngineer)}`,
        `PINNED_APPOINTMENTS_JSON:\n${JSON.stringify(pinnedAppointments)}`,
        `ANALYZED_SITE_SUMMARIES_JSON:\n${JSON.stringify(compactAnalyzedSites)}`,
        `METRICS_AND_APPROVALS:\n${JSON.stringify({
          metrics: digest.metrics,
          awaitingPm: digest.awaitingPmRecords.slice(0, 10).map((r) => ({
            ref: r.reference,
            project: r.project,
            reason: r.approvalReason,
          })),
          lowStock: digest.lowStockMaterials.slice(0, 10).map((m) => ({
            name: m.name,
            total: m.total,
            min: m.minimum,
            unit: m.unit,
          })),
          transfersWaiting: digest.metrics.transfersWaiting,
        })}`,
        `PM_COMMAND_SITES_JSON:\n${JSON.stringify(pmContext.sites)}`,
      ].join('\n\n');

      const {
        result: interaction,
        modelUsed: resolvedModel,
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
        totalTimeoutMs: 48_000,
        sameModelPerAttemptTimeoutMs: 28_000,
        fallbackReserveMs: 18_000,
        fallbackPerAttemptTimeoutMs: 18_000,
        coolDownOnlyKeyErrors: true,
        label: 'erp-finalize',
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

      modelUsed = resolvedModel;
      fallbackUsed = didFallback;
      const rawText = interaction.output_text?.trim();
      if (rawText) {
        const parsed = JSON.parse(rawText) as Record<string, unknown>;
        if (typeof parsed.summary_markdown === 'string' && parsed.summary_markdown.trim()) {
          summaryMarkdown = parsed.summary_markdown.trim().slice(0, 8_000);
        }
        const sanitizedItems = sanitizeActionItems(parsed.action_items);
        if (sanitizedItems.length > 0) actionItems = sanitizedItems;

        const sanitized = sanitizePmBriefing(
          parsed,
          digest,
          enrichedFallbackBriefing,
          pmContext.sites,
          pinnedAppointments
        );
        // Preserve rich per-site analyses inside sitePlans!
        pmBriefing = {
          ...sanitized,
          sitePlans: enrichedPlans,
        };
      }
    } catch (err) {
      aiWarning =
        err instanceof GeminiKeyPoolExhaustedError
          ? err.message
          : err instanceof Error
            ? redactPotentialApiKeys(err.message).slice(0, 180)
            : 'Final schedule AI synthesis failed; built route directly from per-site analyses.';
    }
  }

  const finalDigest: ErpCompactDigest = {
    ...digest,
    pmBriefing,
  };

  const controller = new AbortController();
  const dbTimer = setTimeout(() => controller.abort(), ERP_DB_QUERY_TIMEOUT_MS);
  try {
    const updRes = await sb
      .from('erp_daily_snapshots')
      .update({
        summary_markdown: summaryMarkdown,
        action_items: actionItems,
        raw_digest: finalDigest,
      })
      .eq('id', snapshotId)
      .select(SNAPSHOT_SELECT_COLS)
      .abortSignal(controller.signal)
      .single();

    if (updRes.error) {
      return {
        status: 502,
        headers: { 'Cache-Control': 'no-store' },
        body: { error: 'Failed to save finalized ERP schedule to Supabase.' },
      };
    }

    // Non-fatal auto-sync into Hybrid RAG (overview + routes + all active sites)
    let ragIndexedCount = 0;
    let ragEmbeddedCount = 0;
    let ragSchemaReady = true;
    try {
      const ragKeyState = await getWorkingAiKeyStateFromDb(sb, apiKeys.length);
      const ragChunks = buildAllErpSnapshotRagChunks(
        finalDigest,
        digest.snapshotDate,
        pmContext.sites
      );
      const ragRes = await upsertKnowledgeChunks({
        sb,
        chunks: ragChunks,
        failover: {
          keys: apiKeys,
          dbActiveIndex: ragKeyState.activeIndex,
          dbCooldowns: ragKeyState.cooldowns,
          deadlineMs: Date.now() + 10_000,
          maxAttempts: Math.min(2, apiKeys.length),
          trackCooldowns: false,
        },
      });
      ragIndexedCount = ragRes.upserted;
      ragEmbeddedCount = ragRes.embedded;
      ragSchemaReady = ragRes.schemaReady;
    } catch {
      // Non-fatal: finalized ERP snapshot is already saved
    }

    return {
      status: 200,
      headers: { 'Cache-Control': 'no-store' },
      body: {
        schemaReady: true,
        snapshot: updRes.data,
        ragIndexedCount,
        ragEmbeddedCount,
        ragSchemaReady,
        ...(modelUsed ? { modelUsed, fallbackUsed } : {}),
        ...(aiWarning ? { aiWarning } : {}),
      },
    };
  } catch (err) {
    const isAbort = err instanceof Error && err.name === 'AbortError';
    return {
      status: isAbort ? 504 : 502,
      headers: { 'Cache-Control': 'no-store' },
      body: {
        error: isAbort
          ? 'Timed out while saving finalized ERP schedule.'
          : 'Failed to persist finalized ERP schedule.',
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
