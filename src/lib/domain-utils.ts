import type {
  DailyRoutineCheck,
  PmDailySummary,
  PmSiteLog,
  Site,
  SiteCuringTimer,
} from '../types/database';
import {
  CURING_RULES,
  ROUTINE_BLOCKS,
  SITE_CHECK_ROUTINE_MAP,
  SITE_TOGGLE_FIELDS,
  TOTAL_ROUTINE_ITEMS,
  type RoutineItemDef,
  type SiteToggleKey,
} from './jcg-standards';

/**
 * Returns local calendar date formatted as YYYY-MM-DD.
 */
export function getTodayISO(): string {
  const now = new Date();
  const y = now.getFullYear();
  const m = String(now.getMonth() + 1).padStart(2, '0');
  const d = String(now.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

/**
 * Adds a signed integer number of calendar days to a YYYY-MM-DD string (UTC-safe).
 */
export function addDaysISO(dateISO: string, days: number): string {
  const [y, m, d] = dateISO.split('-').map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d));
  dt.setUTCDate(dt.getUTCDate() + days);
  const yy = dt.getUTCFullYear();
  const mm = String(dt.getUTCMonth() + 1).padStart(2, '0');
  const dd = String(dt.getUTCDate()).padStart(2, '0');
  return `${yy}-${mm}-${dd}`;
}

/**
 * Returns signed day difference (targetISO - baseISO).
 */
export function diffDaysISO(baseISO: string, targetISO: string): number {
  const [by, bm, bd] = baseISO.split('-').map(Number);
  const [ty, tm, td] = targetISO.split('-').map(Number);
  const b = Date.UTC(by, bm - 1, bd);
  const t = Date.UTC(ty, tm - 1, td);
  return Math.round((t - b) / 86_400_000);
}

/**
 * Formats YYYY-MM-DD cleanly for field readability (e.g., "28 Dec 2026").
 */
export function formatDateShort(dateISO: string | null | undefined): string {
  if (!dateISO) return '—';
  const parts = dateISO.split('-').map(Number);
  if (parts.length !== 3 || parts.some(Number.isNaN)) return dateISO;
  const dt = new Date(Date.UTC(parts[0], parts[1] - 1, parts[2]));
  return dt.toLocaleDateString('en-GB', {
    day: 'numeric',
    month: 'short',
    year: 'numeric',
    timeZone: 'UTC',
  });
}

export interface CuringStatus {
  daysElapsed: number;
  pondingEndDate: string | null;
  deshutterDate: string | null;
  curingCompleteDate: string;
  deshutterDaysLeft: number | null;
  curingDaysLeft: number;
  deshutterDue: boolean;
  curingDue: boolean;
  progressPct: number;
  alertLabel: string | null;
}

export function computeCuringStatus(
  timer: SiteCuringTimer,
  todayISO: string
): CuringStatus {
  const rule = CURING_RULES[timer.element_type];
  const daysElapsed = Math.max(0, diffDaysISO(timer.cast_or_start_date, todayISO));
  const pondingEndDate =
    rule.pondingDays > 0 ? addDaysISO(timer.cast_or_start_date, rule.pondingDays) : null;
  const deshutterDate =
    timer.deshutter_days > 0
      ? addDaysISO(timer.cast_or_start_date, timer.deshutter_days)
      : null;
  const curingCompleteDate = addDaysISO(timer.cast_or_start_date, timer.curing_days);

  const deshutterDaysLeft = deshutterDate ? diffDaysISO(todayISO, deshutterDate) : null;
  const curingDaysLeft = diffDaysISO(todayISO, curingCompleteDate);

  const deshutterDue =
    !timer.completed && deshutterDaysLeft !== null && deshutterDaysLeft <= 0;
  const curingDue = !timer.completed && curingDaysLeft <= 0;

  const targetTotal = Math.max(1, timer.curing_days, timer.deshutter_days);
  const progressPct = Math.min(100, Math.round((daysElapsed / targetTotal) * 100));

  let alertLabel: string | null = null;
  if (!timer.completed) {
    if (timer.element_type === 'Beam-Wall Joint' && curingDue) {
      alertLabel = `ready for joint packing (${timer.curing_days} days)`;
    } else if (deshutterDue && timer.deshutter_days === timer.curing_days) {
      alertLabel = `ready for formwork removal (${timer.deshutter_days} days)`;
    } else if (deshutterDue) {
      alertLabel = `ready for de-shuttering (${timer.deshutter_days}d)`;
    } else if (curingDue) {
      alertLabel = `curing complete (${timer.curing_days} days)`;
    }
  }

  return {
    daysElapsed,
    pondingEndDate,
    deshutterDate,
    curingCompleteDate,
    deshutterDaysLeft,
    curingDaysLeft,
    deshutterDue,
    curingDue,
    progressPct,
    alertLabel,
  };
}

export function countCompletedRoutine(
  checks: DailyRoutineCheck[],
  logDate: string
): number {
  const validKeys = new Set(
    ROUTINE_BLOCKS.flatMap((b) => b.items.map((i) => i.key))
  );
  return checks.filter(
    (c) => c.log_date === logDate && c.completed && validKeys.has(c.item_key)
  ).length;
}

export function countSiteChecks(log: PmSiteLog | undefined): number {
  if (!log) return 0;
  return (
    (log.morning_ok ? 1 : 0) +
    (log.tech_drawing_ok ? 1 : 0) +
    (log.client_updated ? 1 : 0) +
    (log.erp_dsr_ok ? 1 : 0) +
    (log.bill_stock_ok ? 1 : 0) +
    (log.tomorrow_ordered ? 1 : 0)
  );
}

export function isSiteIncomplete(log: PmSiteLog | undefined): boolean {
  return countSiteChecks(log) < 6;
}

const SITE_ROUTINE_PREFIX = 'site::';

/**
 * Encodes a site-scoped routine check item inside the shared daily_routine_checks
 * item_key namespace so it persists cleanly in both localStorage and Supabase
 * without requiring schema migrations or double-counting Routine totals.
 */
export function makeSiteRoutineKey(
  siteId: string,
  checkKey: SiteToggleKey,
  itemKey: string
): string {
  return `${SITE_ROUTINE_PREFIX}${siteId}::${checkKey}::${itemKey}`;
}

export function isSiteRoutineKeyForItem(
  storedItemKey: string,
  itemKey: string
): boolean {
  return (
    storedItemKey.startsWith(SITE_ROUTINE_PREFIX) &&
    storedItemKey.endsWith(`::${itemKey}`)
  );
}

export function getSiteCheckLabel(checkKey: SiteToggleKey): string {
  return SITE_TOGGLE_FIELDS.find((f) => f.key === checkKey)?.label ?? checkKey;
}

export interface MappedRoutineItem {
  time: string;
  blockName: string;
  item: RoutineItemDef;
}

export function getSiteCheckRoutineItems(
  checkKey: SiteToggleKey
): MappedRoutineItem[] {
  const keys = SITE_CHECK_ROUTINE_MAP[checkKey] ?? [];
  const lookup = new Map<string, MappedRoutineItem>();
  for (const block of ROUTINE_BLOCKS) {
    for (const item of block.items) {
      lookup.set(item.key, { time: block.time, blockName: block.blockName, item });
    }
  }
  return keys
    .map((k) => lookup.get(k))
    .filter((entry): entry is MappedRoutineItem => Boolean(entry));
}

export function isSiteCheckItemCompleted(
  checks: DailyRoutineCheck[],
  logDate: string,
  siteId: string,
  checkKey: SiteToggleKey,
  itemKey: string
): boolean {
  const scopedKey = makeSiteRoutineKey(siteId, checkKey, itemKey);
  const scoped = checks.find(
    (c) => c.log_date === logDate && c.item_key === scopedKey
  );
  if (scoped) return scoped.completed;
  const global = checks.find(
    (c) => c.log_date === logDate && c.item_key === itemKey
  );
  return global?.completed ?? false;
}

export function computeSiteCheckProgress(
  checks: DailyRoutineCheck[],
  logDate: string,
  siteId: string,
  checkKey: SiteToggleKey
): { done: number; total: number; allDone: boolean } {
  const items = getSiteCheckRoutineItems(checkKey);
  const total = items.length;
  const done = items.filter(({ item }) =>
    isSiteCheckItemCompleted(checks, logDate, siteId, checkKey, item.key)
  ).length;
  return { done, total, allDone: total > 0 && done === total };
}

/**
 * Formats today's PM daily summary and site logs into clean WhatsApp-ready text.
 */
export function formatWhatsAppReport(params: {
  logDate: string;
  routineChecks: DailyRoutineCheck[];
  summary: PmDailySummary | undefined;
  sites: Site[];
  siteLogs: PmSiteLog[];
  openBlockerCount: number;
}): string {
  const { logDate, routineChecks, summary, sites, siteLogs, openBlockerCount } =
    params;
  const doneCount = countCompletedRoutine(routineChecks, logDate);
  const siteMap = new Map(sites.map((s) => [s.id, s]));

  const lines: string[] = [
    `*JCG PM Daily Report — ${formatDateShort(logDate)}*`,
    `Routine: ${doneCount} / ${TOTAL_ROUTINE_ITEMS} Done | Open Blockers: ${openBlockerCount}`,
    '',
  ];

  if (summary?.general_log.trim()) {
    lines.push('*General Daily PM Log*');
    lines.push(summary.general_log.trim());
    lines.push('');
  }

  if (summary?.ceo_simon_sync_notes.trim()) {
    lines.push('*CEO / Simon Sync Notes*');
    lines.push(summary.ceo_simon_sync_notes.trim());
    lines.push('');
  }

  if (summary?.tomorrow_priorities.trim()) {
    lines.push("*Tomorrow's Top Priorities*");
    lines.push(summary.tomorrow_priorities.trim());
    lines.push('');
  }

  const activeSiteLogs = siteLogs.filter(
    (l) =>
      l.log_date === logDate &&
      (l.pm_log_note.trim() ||
        l.audit_or_transfer_note.trim() ||
        l.focus_tag !== 'Normal' ||
        countSiteChecks(l) > 0)
  );

  if (activeSiteLogs.length > 0) {
    lines.push('*Site Updates*');
    activeSiteLogs.sort((a, b) => {
      const sa = siteMap.get(a.site_id)?.name ?? '';
      const sb = siteMap.get(b.site_id)?.name ?? '';
      return sa.localeCompare(sb);
    });
    for (const log of activeSiteLogs) {
      const site = siteMap.get(log.site_id);
      if (!site) continue;
      const checksDone = countSiteChecks(log);
      const focusPart = log.focus_tag !== 'Normal' ? ` [${log.focus_tag}]` : '';
      lines.push(`• *${site.name}* (${site.engineer_name})${focusPart} — ${checksDone}/6 checks`);
      if (log.pm_log_note.trim()) {
        lines.push(`  Log: ${log.pm_log_note.trim()}`);
      }
      if (log.audit_or_transfer_note.trim()) {
        lines.push(`  Audit/Transfer: ${log.audit_or_transfer_note.trim()}`);
      }
    }
  } else {
    lines.push('*Site Updates*');
    lines.push('No site logs recorded yet for this date.');
  }

  return lines.join('\n').trim();
}
