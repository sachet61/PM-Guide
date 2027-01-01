import type {
  BlockerCategory,
  CuringElementType,
  FocusTag,
  WorkspaceData,
} from '../types/database';
import {
  BLOCKER_CATEGORIES,
  CURING_RULES,
  FOCUS_TAGS,
  ROUTINE_BLOCKS,
  SITE_TOGGLE_FIELDS,
  type SiteToggleKey,
} from './jcg-standards.ts';

export type AiSummaryField =
  | 'general_log'
  | 'ceo_simon_sync_notes'
  | 'tomorrow_priorities';

export type AiActionType =
  | 'toggle_routine'
  | 'toggle_site_check'
  | 'append_site_note'
  | 'set_site_focus'
  | 'update_daily_summary'
  | 'create_blocker'
  | 'resolve_blocker'
  | 'create_curing_timer';

export interface AiChatAction {
  id: string;
  type: AiActionType;
  label: string;
  detail: string;
  // Optional typed fields depending on `type`
  itemKey?: string;
  blockName?: string;
  siteId?: string;
  siteName?: string;
  checkKey?: SiteToggleKey;
  completed?: boolean;
  focusTag?: FocusTag;
  noteField?: 'pm_log_note' | 'audit_or_transfer_note';
  summaryField?: AiSummaryField;
  text?: string;
  category?: BlockerCategory;
  title?: string;
  assignedTo?: string;
  dueDate?: string | null;
  blockerId?: string;
  elementType?: CuringElementType;
  elementLabel?: string;
  castDate?: string;
}

export interface AiChatTurn {
  role: 'user' | 'assistant';
  text: string;
}

export interface AiWorkspaceSnapshot {
  logDate: string;
  routineItems: {
    key: string;
    blockName: string;
    time: string;
    title: string;
    completed: boolean;
  }[];
  sites: {
    id: string;
    name: string;
    engineer: string;
    focusTag: FocusTag;
    checks: Record<SiteToggleKey, boolean>;
    pmNote?: string;
    auditNote?: string;
  }[];
  dailySummary: {
    generalLog: string;
    ceoSimonNotes: string;
    tomorrowPriorities: string;
  };
  openBlockers: {
    id: string;
    siteId: string;
    siteName: string;
    category: BlockerCategory;
    title: string;
    assignedTo: string;
    dueDate: string | null;
    status: string;
  }[];
  activeTimers: {
    id: string;
    siteName: string;
    elementType: CuringElementType;
    elementLabel: string;
    castDate: string;
    deshutterDays: number;
    curingDays: number;
  }[];
  recentWhatsappContext?: string;
}

export interface AiChatResponse {
  reply: string;
  actions: AiChatAction[];
}

export const SUMMARY_FIELD_LABELS: Record<AiSummaryField, string> = {
  general_log: 'General Daily PM Log',
  ceo_simon_sync_notes: 'CEO / Simon Sync Notes',
  tomorrow_priorities: "Tomorrow's Top Priorities",
};

const VALID_ROUTINE_LOOKUP = new Map(
  ROUTINE_BLOCKS.flatMap((block) =>
    block.items.map((item) => [item.key, { blockName: block.blockName, title: item.title }])
  )
);

const VALID_CHECK_KEYS = new Set<string>(SITE_TOGGLE_FIELDS.map((f) => f.key));
const CHECK_LABELS = new Map<string, string>(
  SITE_TOGGLE_FIELDS.map((f) => [f.key, f.label])
);
const VALID_FOCUS_TAGS = new Set<string>(FOCUS_TAGS);
const VALID_BLOCKER_CATEGORIES = new Set<string>(BLOCKER_CATEGORIES);
const VALID_ELEMENT_TYPES = new Set<string>(Object.keys(CURING_RULES));
const VALID_SUMMARY_FIELDS = new Set<string>([
  'general_log',
  'ceo_simon_sync_notes',
  'tomorrow_priorities',
]);

const ISO_DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

function clampText(value: unknown, maxLen: number): string {
  if (typeof value !== 'string') return '';
  return value.trim().slice(0, maxLen);
}

function normalizeComparableText(value: string): string {
  return value
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9\s]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function isNearDuplicateLine(existingLine: string, candidateLine: string): boolean {
  const normA = normalizeComparableText(existingLine);
  const normB = normalizeComparableText(candidateLine);
  if (!normA || !normB) return false;
  if (normA === normB) return true;
  if (
    (normA.includes(normB) && normB.length >= 18) ||
    (normB.includes(normA) && normA.length >= 18)
  ) {
    return true;
  }

  const wordsA = new Set(normA.split(' ').filter((w) => w.length > 2));
  const wordsB = new Set(normB.split(' ').filter((w) => w.length > 2));
  if (wordsA.size < 4 || wordsB.size < 4) return false;

  let overlap = 0;
  for (const w of wordsB) {
    if (wordsA.has(w)) overlap++;
  }
  return overlap / Math.max(wordsA.size, wordsB.size) >= 0.85;
}

/**
 * Cleanly appends a new note or to-do line without duplicating exact or
 * near-identical normalized lines or introducing awkward blank gaps.
 */
export function appendNoteLine(existing: string, addition: string): string {
  const cleanAdd = addition.trim();
  if (!cleanAdd) return existing;
  const cleanExisting = existing.trim();
  if (!cleanExisting) return cleanAdd;
  const existingLines = cleanExisting.split('\n').map((l) => l.trim()).filter(Boolean);
  if (existingLines.some((line) => isNearDuplicateLine(line, cleanAdd))) {
    return cleanExisting;
  }
  return `${cleanExisting}\n${cleanAdd}`;
}

export function isDuplicateBlockerAction(
  candidate: { siteId: string; title: string },
  existingBlockers: { site_id: string; title: string; status: string }[]
): boolean {
  const normCandidate = normalizeComparableText(candidate.title);
  if (!normCandidate) return true;
  return existingBlockers.some((b) => {
    if (b.site_id !== candidate.siteId || b.status === 'Resolved') return false;
    return isNearDuplicateLine(b.title, candidate.title);
  });
}

function parseIsoDayMs(dateISO: string): number | null {
  if (!ISO_DATE_RE.test(dateISO)) return null;
  const [y, m, d] = dateISO.split('-').map(Number);
  return Date.UTC(y, m - 1, d);
}

export function isDuplicateCuringTimerAction(
  candidate: { siteId: string; elementType: string; elementLabel: string; castDate: string },
  existingTimers: {
    site_id: string;
    element_type: string;
    element_label: string;
    cast_or_start_date: string;
    completed: boolean;
  }[],
  dayTolerance = 3
): boolean {
  const normLabel = normalizeComparableText(candidate.elementLabel);
  const candidateMs = parseIsoDayMs(candidate.castDate);

  return existingTimers.some((t) => {
    if (t.completed || t.site_id !== candidate.siteId) return false;
    if (t.element_type !== candidate.elementType) return false;

    const existingMs = parseIsoDayMs(t.cast_or_start_date);
    if (candidateMs !== null && existingMs !== null) {
      const diffDays = Math.abs(Math.round((candidateMs - existingMs) / 86_400_000));
      if (diffDays > dayTolerance) return false;
    } else if (t.cast_or_start_date !== candidate.castDate) {
      return false;
    }

    return normalizeComparableText(t.element_label) === normLabel || !normLabel;
  });
}

/**
 * Checks whether a candidate site note already exists in recent (today or yesterday)
 * pm_site_logs for that site so AI/WA batching does not repeat yesterday's update.
 */
export function isNoteAlreadyInLogs(
  siteId: string,
  candidateText: string,
  recentLogs: {
    site_id: string;
    pm_log_note?: string | null;
    audit_or_transfer_note?: string | null;
  }[]
): boolean {
  const cleanAdd = candidateText.trim();
  if (!cleanAdd) return true;
  for (const log of recentLogs) {
    if (log.site_id !== siteId) continue;
    const combined = `${log.pm_log_note ?? ''}\n${log.audit_or_transfer_note ?? ''}`;
    const lines = combined
      .split('\n')
      .map((l) => l.trim())
      .filter(Boolean);
    if (lines.some((line) => isNearDuplicateLine(line, cleanAdd))) {
      return true;
    }
  }
  return false;
}

/**
 * Builds a compact, bounded read-only snapshot of the current workspace so
 * the server-side Gemini model has accurate context for answering questions
 * and proposing exact action targets.
 */
export const AI_MAX_MESSAGE_LEN = 1200;
export const AI_MAX_HISTORY_TURNS = 6;
export const AI_MAX_HISTORY_ITEM_LEN = 500;
export const AI_MAX_SNAPSHOT_BYTES = 36_000;

export function buildAiWorkspaceSnapshot(
  workspace: WorkspaceData,
  logDate: string,
  extraWhatsappContext?: string
): AiWorkspaceSnapshot {
  const siteMap = new Map(workspace.sites.map((s) => [s.id, s]));
  const routineMap = new Map(
    workspace.routineChecks
      .filter((c) => c.log_date === logDate)
      .map((c) => [c.item_key, c.completed])
  );
  const siteLogMap = new Map(
    workspace.siteLogs
      .filter((l) => l.log_date === logDate)
      .map((l) => [l.site_id, l])
  );
  const summary = workspace.dailySummaries.find((s) => s.log_date === logDate);

  return {
    logDate,
    routineItems: ROUTINE_BLOCKS.flatMap((block) =>
      block.items.map((item) => ({
        key: item.key,
        blockName: block.blockName,
        time: block.time,
        title: item.title.slice(0, 80),
        completed: routineMap.get(item.key) ?? false,
      }))
    ),
    sites: workspace.sites.slice(0, 20).map((site) => {
      const log = siteLogMap.get(site.id);
      const pmNote = (log?.pm_log_note ?? '').trim().slice(0, 260);
      const auditNote = (log?.audit_or_transfer_note ?? '').trim().slice(0, 200);
      return {
        id: site.id.slice(0, 64),
        name: site.name.slice(0, 50),
        engineer: site.engineer_name,
        focusTag: log?.focus_tag ?? 'Normal',
        checks: {
          morning_ok: log?.morning_ok ?? false,
          tech_drawing_ok: log?.tech_drawing_ok ?? false,
          client_updated: log?.client_updated ?? false,
          erp_dsr_ok: log?.erp_dsr_ok ?? false,
          bill_stock_ok: log?.bill_stock_ok ?? false,
          tomorrow_ordered: log?.tomorrow_ordered ?? false,
        },
        ...(pmNote ? { pmNote } : {}),
        ...(auditNote ? { auditNote } : {}),
      };
    }),
    dailySummary: {
      generalLog: (summary?.general_log ?? '').slice(0, 500),
      ceoSimonNotes: (summary?.ceo_simon_sync_notes ?? '').slice(0, 500),
      tomorrowPriorities: (summary?.tomorrow_priorities ?? '').slice(0, 500),
    },
    openBlockers: workspace.blockers
      .filter((b) => b.status === 'Open' || b.status === 'In Progress')
      .slice(0, 25)
      .map((b) => ({
        id: b.id.slice(0, 64),
        siteId: b.site_id.slice(0, 64),
        siteName: (siteMap.get(b.site_id)?.name ?? 'Unknown Site').slice(0, 50),
        category: b.category,
        title: b.title.slice(0, 100),
        assignedTo: b.assigned_to.slice(0, 40),
        dueDate: b.due_date,
        status: b.status,
      })),
    activeTimers: workspace.curingTimers
      .filter((t) => !t.completed)
      .slice(0, 20)
      .map((t) => ({
        id: t.id.slice(0, 64),
        siteName: (siteMap.get(t.site_id)?.name ?? 'Unknown Site').slice(0, 50),
        elementType: t.element_type,
        elementLabel: t.element_label.slice(0, 60),
        castDate: t.cast_or_start_date,
        deshutterDays: t.deshutter_days,
        curingDays: t.curing_days,
      })),
    ...(extraWhatsappContext?.trim()
      ? { recentWhatsappContext: extraWhatsappContext.trim().slice(0, 1800) }
      : {}),
  };
}

function findSiteInSnapshot(
  snapshot: AiWorkspaceSnapshot,
  rawSiteId: unknown,
  rawSiteName: unknown
) {
  if (typeof rawSiteId === 'string') {
    const byId = snapshot.sites.find((s) => s.id === rawSiteId);
    if (byId) return byId;
  }
  const needle = typeof rawSiteName === 'string' ? rawSiteName.trim().toLowerCase() : '';
  if (needle) {
    return (
      snapshot.sites.find((s) => s.name.toLowerCase() === needle) ??
      snapshot.sites.find((s) => s.name.toLowerCase().includes(needle))
    );
  }
  return undefined;
}

/**
 * Validates and normalizes AI-proposed actions against the active workspace
 * snapshot so invalid IDs, unknown keys, or oversized text can never mutate data.
 */
export function sanitizeAiActions(
  rawActions: unknown,
  snapshot: AiWorkspaceSnapshot
): AiChatAction[] {
  if (!Array.isArray(rawActions)) return [];
  const valid: AiChatAction[] = [];

  for (let i = 0; i < rawActions.length && valid.length < 20; i++) {
    const raw = rawActions[i];
    if (!raw || typeof raw !== 'object') continue;
    const item = raw as Record<string, unknown>;
    const type = typeof item.type === 'string' ? item.type : '';
    const id = `ai-act-${i + 1}`;

    if (type === 'toggle_routine') {
      const itemKey = clampText(item.itemKey, 16);
      const def = VALID_ROUTINE_LOOKUP.get(itemKey);
      if (!def) continue;
      const completed = item.completed !== false;
      valid.push({
        id,
        type,
        itemKey,
        blockName: def.blockName,
        completed,
        label: completed ? 'Mark Done' : 'Mark Incomplete',
        detail: `${def.blockName}: ${def.title}`,
      });
      continue;
    }

    if (type === 'toggle_site_check') {
      const site = findSiteInSnapshot(snapshot, item.siteId, item.siteName);
      const checkKey = clampText(item.checkKey, 32);
      if (!site || !VALID_CHECK_KEYS.has(checkKey)) continue;
      const completed = item.completed !== false;
      const checkLabel = CHECK_LABELS.get(checkKey) ?? checkKey;
      valid.push({
        id,
        type,
        siteId: site.id,
        siteName: site.name,
        checkKey: checkKey as SiteToggleKey,
        completed,
        label: `${site.name} · ${checkLabel}`,
        detail: completed ? 'Mark site check complete' : 'Clear site check mark',
      });
      continue;
    }

    if (type === 'set_site_focus') {
      const site = findSiteInSnapshot(snapshot, item.siteId, item.siteName);
      const focusTag = clampText(item.focusTag, 32);
      if (!site || !VALID_FOCUS_TAGS.has(focusTag)) continue;
      valid.push({
        id,
        type,
        siteId: site.id,
        siteName: site.name,
        focusTag: focusTag as FocusTag,
        label: `${site.name} · Focus Tag`,
        detail: `Set site focus to ${focusTag}`,
      });
      continue;
    }

    if (type === 'append_site_note') {
      const site = findSiteInSnapshot(snapshot, item.siteId, item.siteName);
      const text = clampText(item.text, 500);
      if (!site || !text) continue;
      const noteField =
        item.noteField === 'audit_or_transfer_note'
          ? 'audit_or_transfer_note'
          : 'pm_log_note';
      const fieldLabel =
        noteField === 'audit_or_transfer_note' ? 'Audit / Transfer Note' : 'PM Site Note';
      valid.push({
        id,
        type,
        siteId: site.id,
        siteName: site.name,
        noteField,
        text,
        label: `${site.name} · ${fieldLabel}`,
        detail: text,
      });
      continue;
    }

    if (type === 'update_daily_summary') {
      const summaryField = clampText(item.summaryField, 40);
      const text = clampText(item.text, 600);
      if (!VALID_SUMMARY_FIELDS.has(summaryField) || !text) continue;
      const field = summaryField as AiSummaryField;
      valid.push({
        id,
        type,
        summaryField: field,
        text,
        label: `Add to ${SUMMARY_FIELD_LABELS[field]}`,
        detail: text,
      });
      continue;
    }

    if (type === 'create_blocker') {
      const site = findSiteInSnapshot(snapshot, item.siteId, item.siteName);
      const title = clampText(item.title, 180);
      if (!site || !title) continue;
      const rawCat = clampText(item.category, 32);
      const category = (
        VALID_BLOCKER_CATEGORIES.has(rawCat) ? rawCat : 'General'
      ) as BlockerCategory;
      const assignedTo = clampText(item.assignedTo, 80) || site.engineer;
      const rawDue = clampText(item.dueDate, 10);
      const dueDate = ISO_DATE_RE.test(rawDue) ? rawDue : null;
      valid.push({
        id,
        type,
        siteId: site.id,
        siteName: site.name,
        category,
        title,
        assignedTo,
        dueDate,
        label: `${site.name} · New ${category} Blocker`,
        detail: `${title} · Assigned to ${assignedTo}${dueDate ? ` · Due ${dueDate}` : ''}`,
      });
      continue;
    }

    if (type === 'resolve_blocker') {
      const blockerId = clampText(item.blockerId, 80);
      const existing = snapshot.openBlockers.find((b) => b.id === blockerId);
      if (!existing) continue;
      valid.push({
        id,
        type,
        blockerId: existing.id,
        siteId: existing.siteId,
        siteName: existing.siteName,
        label: `${existing.siteName} · Resolve Blocker`,
        detail: existing.title,
      });
      continue;
    }

    if (type === 'create_curing_timer') {
      const site = findSiteInSnapshot(snapshot, item.siteId, item.siteName);
      const elementType = clampText(item.elementType, 32);
      const elementLabel = clampText(item.elementLabel, 100);
      const rawDate = clampText(item.castDate, 10);
      const castDate = ISO_DATE_RE.test(rawDate) ? rawDate : snapshot.logDate;
      if (!site || !VALID_ELEMENT_TYPES.has(elementType) || !elementLabel) continue;
      const typedElement = elementType as CuringElementType;
      const rule = CURING_RULES[typedElement];
      valid.push({
        id,
        type,
        siteId: site.id,
        siteName: site.name,
        elementType: typedElement,
        elementLabel,
        castDate,
        label: `${site.name} · New ${typedElement} Timer`,
        detail: `${elementLabel} · Start ${castDate} (${rule.curingDays}d cure)`,
      });
    }
  }

  return valid;
}

/**
 * JSON Schema passed to Gemini Interactions API `response_format` so outputs
 * stay structured and predictable across one fast server round-trip.
 */
export const AI_RESPONSE_JSON_SCHEMA = {
  type: 'object',
  properties: {
    reply: {
      type: 'string',
      description:
        'A concise, friendly plain-text response summarizing what was answered or proposed for JCG PM Command. No markdown HTML.',
    },
    actions: {
      type: 'array',
      description:
        'Optional list of concrete workspace actions for the PM to review and apply. Leave empty for pure questions or summaries.',
      items: {
        type: 'object',
        properties: {
          type: {
            type: 'string',
            enum: [
              'toggle_routine',
              'toggle_site_check',
              'append_site_note',
              'set_site_focus',
              'update_daily_summary',
              'create_blocker',
              'resolve_blocker',
              'create_curing_timer',
            ],
          },
          itemKey: {
            type: 'string',
            description: 'Routine item key (e.g., m1..m4, d1..d5, a1..a5, e1..e2).',
          },
          siteId: {
            type: 'string',
            description: 'Exact site ID from the provided workspace snapshot.',
          },
          siteName: {
            type: 'string',
            description: 'Exact site name from the provided workspace snapshot.',
          },
          checkKey: {
            type: 'string',
            enum: [
              'morning_ok',
              'tech_drawing_ok',
              'client_updated',
              'erp_dsr_ok',
              'bill_stock_ok',
              'tomorrow_ordered',
            ],
          },
          completed: {
            type: 'boolean',
          },
          focusTag: {
            type: 'string',
            enum: ['Normal', 'Dhalan', 'Mobilization', 'Testing', 'Blocked'],
          },
          noteField: {
            type: 'string',
            enum: ['pm_log_note', 'audit_or_transfer_note'],
          },
          summaryField: {
            type: 'string',
            enum: ['general_log', 'ceo_simon_sync_notes', 'tomorrow_priorities'],
          },
          text: {
            type: 'string',
            description: 'Concise text note, to-do item, priority, or log entry.',
          },
          category: {
            type: 'string',
            enum: [
              'Drawing',
              'Material',
              'Machine',
              'Safety',
              'Client',
              'Neighbor',
              'General',
            ],
          },
          title: {
            type: 'string',
            description: 'Short clear blocker title.',
          },
          assignedTo: {
            type: 'string',
          },
          dueDate: {
            type: 'string',
            description: 'ISO date YYYY-MM-DD if specified.',
          },
          blockerId: {
            type: 'string',
            description: 'Exact blocker ID from openBlockers when resolving a blocker.',
          },
          elementType: {
            type: 'string',
            enum: [
              'Slab',
              'Staircase',
              'Column/Beam',
              'Wall/Plaster',
              'Beam-Wall Joint',
            ],
          },
          elementLabel: {
            type: 'string',
            description: 'Short description like 1st Slab or Ground Floor Wall.',
          },
          castDate: {
            type: 'string',
            description: 'ISO date YYYY-MM-DD when cast or started.',
          },
        },
        required: ['type'],
      },
    },
  },
  required: ['reply', 'actions'],
} as const;
