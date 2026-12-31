/**
 * Strictly READ-ONLY Jadan Software ERP client (Laravel Sanctum cookie auth).
 * Only performs POST /api/auth/login for a transient session cookie and
 * parallel GET requests against approved read-only endpoints.
 * Never logs, persists, or returns credentials or session cookies.
 */

export const DEFAULT_ERP_URL = 'https://software.jadanconstructiongroup.com';
export const ERP_LOGIN_TIMEOUT_MS = 10_000;
export const ERP_FETCH_TIMEOUT_MS = 15_000;

export interface ErpConfig {
  baseUrl: string;
  email: string;
  password: string;
}

export interface ErpMetrics {
  activeProjects: number;
  todayReportsCount: number;
  awaitingPmCount: number;
  lowStockCount: number;
  transfersWaiting: number;
  pendingLeaveCount: number;
  pendingVerificationsCount: number;
  unreadNotificationsCount: number;
  missingReportsCount?: number;
}

export interface ErpDigestProject {
  id: string;
  code: string;
  name: string;
  location: string;
  engineer: string;
  manager: string;
  status: string;
  targetDate: string;
}

export interface ErpDigestReport {
  id: string;
  date: string;
  project: string;
  weather: string;
  status: string;
  problems: string;
  decisions: string;
  requirementCount: number;
  manpowerNote: string;
  reviewNote: string;
  workItems?: string[];
  receivedSummary?: string;
  consumedSummary?: string;
  requirementItems?: string[];
}

export interface ErpDigestMissingReport {
  project: string;
  code: string;
  engineer: string;
  lastReportDate: string | null;
  daysSinceLastReport: number | null;
}

export interface ErpDigestReportTrendDay {
  date: string;
  status: string;
  workSummary: string;
  problems: string;
  manpowerNote: string;
  requirements: string[];
}

export interface ErpDigestProjectTrend {
  project: string;
  engineer: string;
  reportCount7d: number;
  problemDays7d: number;
  days: ErpDigestReportTrendDay[];
}

export type ErpRedFlagSeverity = 'Critical' | 'High' | 'Medium' | 'Low';
export type ErpRedFlagCategory =
  | 'Missing Report'
  | 'Material Risk'
  | 'Quality / Curing'
  | 'Slow Progress / Manpower'
  | 'WhatsApp–ERP Mismatch';
export type ErpSuggestedActionType = 'blocker' | 'timer' | 'note' | 'none';

export interface ErpRedFlag {
  id: string;
  severity: ErpRedFlagSeverity;
  category: ErpRedFlagCategory;
  project: string;
  siteId: string;
  engineer: string;
  title: string;
  evidence: string;
  assumption: string;
  suggestedActionType: ErpSuggestedActionType;
  suggestedTitle: string;
  blockerCategory?: 'Drawing' | 'Material' | 'Machine' | 'Safety' | 'Client' | 'Neighbor' | 'General';
  suggestedElementType?: 'Slab' | 'Staircase' | 'Column/Beam' | 'Wall/Plaster' | 'Beam-Wall Joint';
  suggestedElementLabel?: string;
  suggestedCastDate?: string;
}

export interface ErpDigestLastSiteReport {
  project: string;
  code: string;
  engineer: string;
  lastReportDate: string;
  daysSinceLastReport: number | null;
  status: string;
  weather: string;
  manpowerNote: string;
  workItems: string[];
  receivedSummary: string;
  consumedSummary: string;
  requirementItems: string[];
  problems: string;
  decisions: string;
  reviewNote: string;
}

export interface ErpSitePlan {
  id: string;
  project: string;
  siteId: string;
  engineer: string;
  lastReportDate: string;
  daysSinceLastReport: number | null;
  stageSummary: string;
  matchedSopCodes: string[];
  actionPlan: string[];
  engineerDirective: string;
  nextChecks: string[];
  suggestedActionType: ErpSuggestedActionType;
  suggestedTitle: string;
  blockerCategory?: 'Drawing' | 'Material' | 'Machine' | 'Safety' | 'Client' | 'Neighbor' | 'General';
  suggestedElementType?: 'Slab' | 'Staircase' | 'Column/Beam' | 'Wall/Plaster' | 'Beam-Wall Joint';
  suggestedElementLabel?: string;
  suggestedCastDate?: string;
}

export interface ErpEngineerDirective {
  engineer: string;
  sites: string[];
  missingReports: string[];
  priorities: string[];
  watchOuts: string[];
  sopRefs?: string[];
  sopPlan?: string[];
  whatsappMessage: string;
}

export interface ErpSimonBrief {
  headline: string;
  bullets: string[];
  approvalsNeeded: string[];
  escalations: string[];
  copyText: string;
}

export interface ErpProcurementItem {
  item: string;
  project: string;
  reason: string;
  urgency: 'Critical' | 'High' | 'Medium';
}

export interface ErpProcurementList {
  urgentItems: ErpProcurementItem[];
  waitingTransfersNote: string;
  copyText: string;
}

export interface ErpCrossCheckFinding {
  type: 'Mismatch' | 'Confirmed' | 'Gap';
  project: string;
  detail: string;
}

export interface ErpPmCrossCheckSummary {
  sitesCount: number;
  openBlockersCount: number;
  activeTimersCount: number;
  whatsappMessagesCount: number;
  warning?: string;
}

export interface ErpPmBriefing {
  redFlags: ErpRedFlag[];
  sitePlans?: ErpSitePlan[];
  engineerDirectives: ErpEngineerDirective[];
  simonBrief: ErpSimonBrief;
  procurementList: ErpProcurementList;
  crossCheckFindings: ErpCrossCheckFinding[];
}

export interface ErpDigestRecord {
  id: string;
  reference: string;
  date: string;
  requiredDate: string;
  project: string;
  status: string;
  awaitingPm: boolean;
  approvalReason: string;
  requestedBy: string;
  lineCount: number;
  lineSummary: string;
  submittedAt: string;
}

export interface ErpDigestLowStockItem {
  key: string;
  name: string;
  unit: string;
  category: string;
  total: number;
  minimum: number;
  siteCount: number;
  affectedSites: string[];
}

export interface ErpDigestNotification {
  id: string;
  type: string;
  title: string;
  body: string;
  project: string;
  priority: string;
  readAt: string | null;
  acknowledgedAt: string | null;
  createdAt: string;
}

export interface ErpDigestWeeklyReport {
  id: string;
  project: string;
  engineer: string;
  start: string;
  end: string;
  status: string;
  sentBack: boolean;
  sentAt: string;
}

export interface ErpDigestVerification {
  id: string;
  summary: string;
  date: string;
  project: string;
  status: string;
  createdByName: string;
}

export interface ErpDigestLeave {
  id: string;
  name: string;
  status: string;
  from: string;
  to: string;
  days: number;
  reason: string;
  note: string;
}

export interface ErpDigestAttendanceSummary {
  today: string;
  totalRows: number;
  presentCount: number;
  absentCount: number;
  pendingCount: number;
  unconfirmedNames: string[];
}

export interface ErpCompactDigest {
  snapshotDate: string;
  stockAsOf: string;
  metrics: ErpMetrics;
  activeProjects: ErpDigestProject[];
  reports: ErpDigestReport[];
  lastSiteReports?: ErpDigestLastSiteReport[];
  missingTodayReports?: ErpDigestMissingReport[];
  sevenDayTrends?: ErpDigestProjectTrend[];
  pmCrossCheck?: ErpPmCrossCheckSummary;
  pmBriefing?: ErpPmBriefing;
  awaitingPmRecords: ErpDigestRecord[];
  lowStockMaterials: ErpDigestLowStockItem[];
  transfersWaiting: number;
  notifications: ErpDigestNotification[];
  sentBackWeeklyReports: ErpDigestWeeklyReport[];
  pendingVerifications: ErpDigestVerification[];
  pendingLeaves: ErpDigestLeave[];
  attendanceToday: ErpDigestAttendanceSummary;
  warnings: string[];
}

export interface ErpRawPayloads {
  state: Record<string, unknown>;
  stockAll: Record<string, unknown> | null;
  notifications: unknown[] | null;
  weeklyReports: unknown[] | null;
  verification: unknown[] | null;
  leave: Record<string, unknown> | null;
  managerAttendance: Record<string, unknown> | null;
  warnings?: string[];
}

export function getErpConfigFromEnv(): ErpConfig | null {
  const rawUrl = (process.env.ERP_URL || DEFAULT_ERP_URL).trim();
  const email = (process.env.ERP_USER || '').trim();
  const password = (process.env.ERP_PASS || '').trim();

  if (!email || !password) return null;

  let parsed: URL;
  try {
    parsed = new URL(rawUrl);
  } catch {
    return null;
  }
  if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') {
    return null;
  }

  return {
    baseUrl: parsed.origin + parsed.pathname.replace(/\/+$/, ''),
    email,
    password,
  };
}

export function isErpConfigured(): boolean {
  return getErpConfigFromEnv() !== null;
}

function parseSetCookieHeaders(headers: Headers): Map<string, string> {
  const rawCookies: string[] = [];

  const maybeGetSetCookie = (headers as Headers & { getSetCookie?: () => string[] }).getSetCookie;
  if (typeof maybeGetSetCookie === 'function') {
    const list = maybeGetSetCookie.call(headers);
    if (Array.isArray(list)) {
      rawCookies.push(...list);
    }
  }

  if (rawCookies.length === 0) {
    const single = headers.get('set-cookie');
    if (single) {
      // Split only on commas that begin a new cookie pair (`name=`), avoiding `Expires=Day, ...`
      const parts = single.split(/,(?=\s*[!#$%&'*+\-.^_`|~0-9A-Za-z]+=)/);
      rawCookies.push(...parts);
    }
  }

  const pairs = new Map<string, string>();
  for (const entry of rawCookies) {
    const firstSegment = entry.split(';')[0]?.trim() ?? '';
    const eqIdx = firstSegment.indexOf('=');
    if (eqIdx <= 0) continue;
    const name = firstSegment.slice(0, eqIdx).trim();
    const value = firstSegment.slice(eqIdx + 1).trim();
    if (!name) continue;
    pairs.set(name, value);
  }
  return pairs;
}

export function mergeCookiesFromResponse(
  jar: Map<string, string>,
  headers: Headers
): Map<string, string> {
  for (const [name, value] of parseSetCookieHeaders(headers)) {
    if (!value) {
      jar.delete(name);
    } else {
      jar.set(name, value);
    }
  }
  return jar;
}

export function formatCookieHeader(jar: Map<string, string>): string {
  return Array.from(jar.entries())
    .filter(([, value]) => Boolean(value))
    .map(([k, v]) => `${k}=${v}`)
    .join('; ');
}

export function getXsrfTokenFromCookieJar(jar: Map<string, string>): string | null {
  const raw = jar.get('XSRF-TOKEN') ?? jar.get('xsrf-token');
  if (!raw) return null;
  try {
    return decodeURIComponent(raw);
  } catch {
    return raw;
  }
}

function extractMetaCsrfToken(html: string): string | null {
  const match =
    /<meta\s+[^>]*name=["']csrf-token["'][^>]*content=["']([^"']+)["']/i.exec(html) ||
    /<meta\s+[^>]*content=["']([^"']+)["'][^>]*name=["']csrf-token["']/i.exec(html);
  return match?.[1]?.trim() || null;
}

/**
 * Splits a combined `Set-Cookie` header string without breaking `Expires=Wed, ...`
 * timestamps, and extracts only `name=value` pairs for the outbound `Cookie` header.
 */
export function extractCookieHeaderFromResponse(headers: Headers): string {
  const jar = mergeCookiesFromResponse(new Map<string, string>(), headers);
  return formatCookieHeader(jar);
}

function asRecord(val: unknown): Record<string, unknown> {
  return val && typeof val === 'object' && !Array.isArray(val)
    ? (val as Record<string, unknown>)
    : {};
}

function asArray(val: unknown): unknown[] {
  return Array.isArray(val) ? val : [];
}

function asStr(val: unknown, maxLen = 240): string {
  if (typeof val === 'string') return val.trim().slice(0, maxLen);
  if (typeof val === 'number' && Number.isFinite(val)) return String(val);
  return '';
}

function asNum(val: unknown, fallback = 0): number {
  const num = Number(val);
  return Number.isFinite(num) ? num : fallback;
}

function compactValueToText(val: unknown, maxLen = 220): string {
  if (typeof val === 'string') return val.trim().slice(0, maxLen);
  if (Array.isArray(val)) {
    const parts = val
      .slice(0, 6)
      .map((item) => {
        if (typeof item === 'string') return item.trim();
        if (item && typeof item === 'object') {
          const obj = item as Record<string, unknown>;
          return (
            asStr(obj.title) ||
            asStr(obj.text) ||
            asStr(obj.issue) ||
            asStr(obj.problem) ||
            asStr(obj.description) ||
            asStr(obj.note) ||
            asStr(obj.name) ||
            asStr(obj.item) ||
            ''
          );
        }
        return '';
      })
      .filter(Boolean);
    return parts.join('; ').slice(0, maxLen);
  }
  return '';
}

function hasNonEmptyContent(val: unknown): boolean {
  if (!val) return false;
  if (typeof val === 'string') return val.trim().length > 0;
  if (Array.isArray(val)) return val.some((entry) => Boolean(compactValueToText(entry, 40) || entry));
  if (typeof val === 'object') return Object.keys(val as Record<string, unknown>).length > 0;
  return false;
}

function isClosedProjectStatus(status: string): boolean {
  return /completed|closed|archived|cancelled|canceled|hand(?:ed)?\s*over|inactive/i.test(
    status
  );
}

function isPendingRecordStatus(status: string): boolean {
  return /pending|awaiting|submitted|review|open|requested/i.test(status);
}

function isPendingApprovalStatus(status: string): boolean {
  if (!status) return true;
  return !/approved|verified|completed|rejected|declined|cancelled|canceled|closed|resolved|done/i.test(
    status
  );
}

function isHighPriorityNotification(n: Record<string, unknown>): boolean {
  const priority = asStr(n.priority, 40).toLowerCase();
  const type = asStr(n.type, 60).toLowerCase();
  if (/high|urgent|critical|alert|important|blocker/.test(priority)) return true;
  if (/approval|awaiting|urgent|alert|low_stock|blocker|escalation/.test(type)) return true;
  return false;
}

function extractDateISO(val: unknown): string {
  const s = asStr(val, 40);
  const match = /^(\d{4}-\d{2}-\d{2})/.exec(s);
  return match ? match[1] : '';
}

export function getTodayISOInTimeZone(now = new Date(), timeZone?: string): string {
  const tz = (timeZone || process.env.APP_TIMEZONE || 'Asia/Kathmandu').trim();
  try {
    return new Intl.DateTimeFormat('en-CA', {
      timeZone: tz,
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
    }).format(now);
  } catch {
    return now.toISOString().slice(0, 10);
  }
}

function summarizeRecordLines(lines: unknown): { count: number; summary: string } {
  const arr = asArray(lines);
  if (arr.length === 0) return { count: 0, summary: '' };
  const preview = arr
    .slice(0, 4)
    .map((line) => {
      if (typeof line === 'string') return line.trim().slice(0, 40);
      const obj = asRecord(line);
      const name = asStr(obj.name || obj.material || obj.item || obj.description, 40);
      const qty = asStr(obj.qty || obj.quantity || obj.amount, 16);
      const unit = asStr(obj.unit, 12);
      return [name, qty ? `${qty}${unit ? ` ${unit}` : ''}` : ''].filter(Boolean).join(': ');
    })
    .filter(Boolean)
    .join(', ');
  const suffix = arr.length > 4 ? ` (+${arr.length - 4} more)` : '';
  return { count: arr.length, summary: `${preview}${suffix}`.slice(0, 180) };
}

function formatSingleReportRow(entry: unknown, maxLen = 72): string {
  if (typeof entry === 'string') return entry.trim().slice(0, maxLen);
  if (!entry || typeof entry !== 'object') return '';
  const obj = asRecord(entry);
  const label = asStr(
    obj.item ||
      obj.material ||
      obj.work ||
      obj.task ||
      obj.activity ||
      obj.description ||
      obj.name ||
      obj.title ||
      obj.particulars ||
      obj.note,
    48
  );
  const qty = asStr(obj.qty ?? obj.quantity ?? obj.receivedQty ?? obj.consumedQty ?? obj.amount, 16);
  const unit = asStr(obj.unit || obj.uom, 12);
  const status = asStr(obj.status || obj.progress || obj.location, 24);
  const parts: string[] = [];
  if (label) parts.push(label);
  if (qty) parts.push(`${qty}${unit ? ` ${unit}` : ''}`);
  if (status && (!label || !label.toLowerCase().includes(status.toLowerCase()))) {
    parts.push(`(${status})`);
  }
  return parts.join(' ').trim().slice(0, maxLen);
}

function extractRowLabelList(val: unknown, maxItems = 8, maxItemLen = 72): string[] {
  if (!val) return [];
  if (typeof val === 'string') {
    const trimmed = val.trim();
    return trimmed ? [trimmed.slice(0, maxItemLen)] : [];
  }
  if (!Array.isArray(val)) return [];
  const items: string[] = [];
  for (const entry of val) {
    const formatted = formatSingleReportRow(entry, maxItemLen);
    if (!formatted) continue;
    items.push(formatted);
    if (items.length >= maxItems) break;
  }
  return items;
}

function summarizeReportRows(val: unknown, maxItems = 6, maxTotalLen = 220): string {
  if (!val) return '';
  if (typeof val === 'string') return val.trim().slice(0, maxTotalLen);
  const arr = asArray(val);
  if (arr.length === 0) return '';
  const items = extractRowLabelList(arr, maxItems, 60);
  if (items.length === 0) return '';
  const extra = arr.length > maxItems ? ` (+${arr.length - maxItems} more)` : '';
  return `${items.join('; ')}${extra}`.slice(0, maxTotalLen);
}

function diffDaysISO(fromDateISO: string, toDateISO: string): number | null {
  const fromMs = Date.parse(`${fromDateISO}T00:00:00Z`);
  const toMs = Date.parse(`${toDateISO}T00:00:00Z`);
  if (!Number.isFinite(fromMs) || !Number.isFinite(toMs)) return null;
  return Math.max(0, Math.round((toMs - fromMs) / 86_400_000));
}

function normalizeProjectKey(val: string): string {
  return val.trim().toLowerCase().replace(/\s+/g, ' ');
}

/**
 * Filters raw Jadan ERP JSON payloads into a compact, high-signal digest
 * suitable for Gemini analysis and `erp_daily_snapshots.raw_digest`.
 */
export function buildCompactErpDigest(
  raw: ErpRawPayloads,
  options?: { now?: Date; timeZone?: string }
): ErpCompactDigest {
  const now = options?.now ?? new Date();
  const snapshotDate = getTodayISOInTimeZone(now, options?.timeZone);
  const cutoffMs = now.getTime() - 48 * 60 * 60 * 1000;
  const cutoff7dMs = now.getTime() - 7 * 24 * 60 * 60 * 1000;
  const warnings = [...(raw.warnings ?? [])];

  // 1. Projects
  const state = asRecord(raw.state);
  const workspace = asRecord(state.workspace);
  const rawProjects = asArray(workspace.projects ?? state.projects);
  const projectNameById = new Map<string, string>();
  const projectEngineerByName = new Map<string, string>();
  const activeProjects: ErpDigestProject[] = [];

  for (const p of rawProjects) {
    const obj = asRecord(p);
    const id = asStr(obj.id ?? obj.projectId, 64);
    const name = asStr(obj.name || obj.title || obj.code, 100);
    if (id && name) projectNameById.set(id, name);

    const status = asStr(obj.status, 40) || 'Active';
    if (isClosedProjectStatus(status)) continue;

    const resolvedName = name || id || 'Unnamed Project';
    const engineer = asStr(obj.engineer || obj.engineerName, 60);
    if (engineer) projectEngineerByName.set(normalizeProjectKey(resolvedName), engineer);

    activeProjects.push({
      id,
      code: asStr(obj.code, 30),
      name: resolvedName,
      location: asStr(obj.location, 80),
      engineer,
      manager: asStr(obj.manager || obj.managerName, 60),
      status,
      targetDate: extractDateISO(obj.targetDate),
    });
  }

  const resolveProjectName = (projectId: unknown, fallbackName?: unknown): string => {
    const fb = asStr(fallbackName, 100);
    if (fb) return fb;
    const pid = asStr(projectId, 64);
    if (!pid) return '';
    return projectNameById.get(pid) || pid;
  };

  // 2. Daily Reports (rich 48h + problems/decisions/req; plus 7-day trend + missing today detection)
  const rawReports = asArray(state.reports);
  let todayReportsCount = 0;
  const candidateReports: Array<{ sortKey: string; report: ErpDigestReport }> = [];
  const todayReportedKeys = new Set<string>();
  const lastReportDateByKey = new Map<string, string>();
  const latestReportByKey = new Map<
    string,
    {
      date: string;
      status: string;
      weather: string;
      manpowerNote: string;
      workItems: string[];
      receivedSummary: string;
      consumedSummary: string;
      requirementItems: string[];
      problems: string;
      decisions: string;
      reviewNote: string;
    }
  >();
  const trendBuckets = new Map<string, { project: string; engineer: string; days: ErpDigestReportTrendDay[] }>();

  const recordProjectDate = (key: string, dateStr: string) => {
    if (!key || !dateStr) return;
    const norm = normalizeProjectKey(key);
    const prev = lastReportDateByKey.get(norm);
    if (!prev || dateStr > prev) {
      lastReportDateByKey.set(norm, dateStr);
    }
  };

  for (const r of rawReports) {
    const obj = asRecord(r);
    const dateStr =
      extractDateISO(obj.date) ||
      extractDateISO(obj.reportDate) ||
      extractDateISO(obj.approvedAtPrecise) ||
      extractDateISO(obj.createdAt);

    const rawProjectId = asStr(obj.projectId, 64);
    const projectName = resolveProjectName(obj.projectId, obj.project || obj.projectName);
    const projectNorm = normalizeProjectKey(projectName);

    const workItems = extractRowLabelList(obj.workItems ?? obj.works ?? obj.workDone, 8, 80);
    const receivedSummary = summarizeReportRows(obj.receivedRows ?? obj.materialsReceived, 6, 200);
    const consumedSummary = summarizeReportRows(obj.consumedRows ?? obj.materialsConsumed, 6, 200);
    const requirementItems = extractRowLabelList(obj.requirementRows, 8, 72);
    const reqCount = asArray(obj.requirementRows).length;
    const problems = compactValueToText(obj.problems, 200);
    const decisions = compactValueToText(obj.decisions, 180);
    const manpowerNote = asStr(obj.manpowerNote, 120);
    const reviewNote = asStr(obj.reviewNote, 140);
    const status = asStr(obj.status, 40);
    const weather = asStr(obj.weather, 40);

    if (dateStr) {
      if (rawProjectId) recordProjectDate(rawProjectId, dateStr);
      if (projectName) recordProjectDate(projectName, dateStr);
      if (dateStr === snapshotDate) {
        todayReportsCount++;
        if (rawProjectId) todayReportedKeys.add(normalizeProjectKey(rawProjectId));
        if (projectName) todayReportedKeys.add(projectNorm);
      }

      const snapshotEntry = {
        date: dateStr,
        status,
        weather,
        manpowerNote,
        workItems: workItems.slice(0, 6),
        receivedSummary: receivedSummary.slice(0, 140),
        consumedSummary: consumedSummary.slice(0, 140),
        requirementItems: requirementItems.slice(0, 6),
        problems: problems.slice(0, 160),
        decisions: decisions.slice(0, 140),
        reviewNote: reviewNote.slice(0, 120),
      };
      const storeLatest = (key: string) => {
        if (!key) return;
        const norm = normalizeProjectKey(key);
        const existing = latestReportByKey.get(norm);
        if (!existing || dateStr >= existing.date) {
          // On same-day ties prefer the entry with richer work/problem content
          if (
            existing &&
            dateStr === existing.date &&
            existing.workItems.length + (existing.problems ? 1 : 0) >
              snapshotEntry.workItems.length + (snapshotEntry.problems ? 1 : 0)
          ) {
            return;
          }
          latestReportByKey.set(norm, snapshotEntry);
        }
      };
      if (rawProjectId) storeLatest(rawProjectId);
      if (projectName) storeLatest(projectName);
    }

    const reportMs = dateStr ? Date.parse(`${dateStr}T23:59:59Z`) : NaN;
    const isRecent = Number.isFinite(reportMs) && reportMs >= cutoffMs;
    const isWithin7d = Number.isFinite(reportMs) && reportMs >= cutoff7dMs;

    if (isWithin7d && projectName) {
      const bucketKey = projectNorm;
      let bucket = trendBuckets.get(bucketKey);
      if (!bucket) {
        bucket = {
          project: projectName,
          engineer:
            asStr(obj.engineer || obj.engineerName, 60) ||
            projectEngineerByName.get(projectNorm) ||
            '',
          days: [],
        };
        trendBuckets.set(bucketKey, bucket);
      }
      bucket.days.push({
        date: dateStr,
        status,
        workSummary: workItems.slice(0, 3).join('; ').slice(0, 120),
        problems: problems.slice(0, 120),
        manpowerNote: manpowerNote.slice(0, 80),
        requirements: requirementItems.slice(0, 4),
      });
    }

    const hasProblems = hasNonEmptyContent(obj.problems);
    const hasDecisions = hasNonEmptyContent(obj.decisions);

    if (!isRecent && !hasProblems && !hasDecisions && reqCount === 0) {
      continue;
    }

    candidateReports.push({
      sortKey: `${dateStr || '0000-00-00'}:${hasProblems ? '1' : '0'}:${asStr(obj.id, 30)}`,
      report: {
        id: asStr(obj.id, 64),
        date: dateStr,
        project: projectName,
        weather: asStr(obj.weather, 40),
        status,
        problems,
        decisions,
        requirementCount: reqCount,
        manpowerNote,
        reviewNote,
        ...(workItems.length > 0 ? { workItems } : {}),
        ...(receivedSummary ? { receivedSummary } : {}),
        ...(consumedSummary ? { consumedSummary } : {}),
        ...(requirementItems.length > 0 ? { requirementItems } : {}),
      },
    });
  }

  candidateReports.sort((a, b) => b.sortKey.localeCompare(a.sortKey));
  // Prioritize reports with problems/requirements and keep digest compact (max 30)
  const reports = candidateReports
    .sort((a, b) => {
      const aIssue = a.report.problems || a.report.requirementCount > 0 ? 1 : 0;
      const bIssue = b.report.problems || b.report.requirementCount > 0 ? 1 : 0;
      if (a.report.date !== b.report.date) {
        return b.report.date.localeCompare(a.report.date);
      }
      return bIssue - aIssue;
    })
    .slice(0, 30)
    .map((entry) => entry.report);

  // Deterministic missing-today-report detection & actual latest report per active project
  const missingTodayReports: ErpDigestMissingReport[] = [];
  const lastSiteReports: ErpDigestLastSiteReport[] = [];
  for (const p of activeProjects) {
    const idKey = p.id ? normalizeProjectKey(p.id) : '';
    const nameKey = normalizeProjectKey(p.name);
    const latestById = idKey ? latestReportByKey.get(idKey) : undefined;
    const latestByName = latestReportByKey.get(nameKey);
    const chosenLatest =
      latestById && latestByName
        ? latestById.date >= latestByName.date
          ? latestById
          : latestByName
        : latestById || latestByName;

    if (chosenLatest) {
      lastSiteReports.push({
        project: p.name,
        code: p.code,
        engineer: p.engineer,
        lastReportDate: chosenLatest.date,
        daysSinceLastReport: diffDaysISO(chosenLatest.date, snapshotDate),
        status: chosenLatest.status,
        weather: chosenLatest.weather,
        manpowerNote: chosenLatest.manpowerNote,
        workItems: chosenLatest.workItems,
        receivedSummary: chosenLatest.receivedSummary,
        consumedSummary: chosenLatest.consumedSummary,
        requirementItems: chosenLatest.requirementItems,
        problems: chosenLatest.problems,
        decisions: chosenLatest.decisions,
        reviewNote: chosenLatest.reviewNote,
      });
    }

    if (
      (idKey && todayReportedKeys.has(idKey)) ||
      todayReportedKeys.has(nameKey)
    ) {
      continue;
    }
    const lastById = idKey ? lastReportDateByKey.get(idKey) : undefined;
    const lastByName = lastReportDateByKey.get(nameKey);
    const lastReportDate =
      lastById && lastByName
        ? lastById > lastByName
          ? lastById
          : lastByName
        : lastById || lastByName || null;
    const daysSinceLastReport = lastReportDate
      ? diffDaysISO(lastReportDate, snapshotDate)
      : null;

    missingTodayReports.push({
      project: p.name,
      code: p.code,
      engineer: p.engineer,
      lastReportDate,
      daysSinceLastReport,
    });
  }
  missingTodayReports.sort((a, b) => {
    const aRank = a.daysSinceLastReport === null ? 9999 : a.daysSinceLastReport;
    const bRank = b.daysSinceLastReport === null ? 9999 : b.daysSinceLastReport;
    if (bRank !== aRank) return bRank - aRank;
    return a.project.localeCompare(b.project);
  });

  // Compact 7-day rolling trends per project (max 7 days/project, max 25 projects)
  const sevenDayTrends: ErpDigestProjectTrend[] = Array.from(trendBuckets.values())
    .map((bucket) => {
      const sortedDays = bucket.days
        .sort((a, b) => b.date.localeCompare(a.date))
        .slice(0, 7);
      return {
        project: bucket.project,
        engineer: bucket.engineer,
        reportCount7d: sortedDays.length,
        problemDays7d: sortedDays.filter((d) => Boolean(d.problems)).length,
        days: sortedDays,
      };
    })
    .sort((a, b) => {
      if (b.problemDays7d !== a.problemDays7d) return b.problemDays7d - a.problemDays7d;
      if (a.reportCount7d !== b.reportCount7d) return a.reportCount7d - b.reportCount7d;
      return a.project.localeCompare(b.project);
    })
    .slice(0, 25);

  // 3. Records awaiting PM approval or pending (exclude deleted: true; cap at 30)
  const rawRecords = asArray(state.records);
  const matchingRecords: Array<{ sortKey: string; record: ErpDigestRecord }> = [];

  for (const rec of rawRecords) {
    const obj = asRecord(rec);
    if (obj.deleted === true) continue;
    if (obj.cancelReason && /cancel/i.test(asStr(obj.status, 40))) continue;

    const status = asStr(obj.status, 50);
    const awaitingPm = Boolean(obj.awaitingPm);
    if (!awaitingPm && !isPendingRecordStatus(status)) continue;

    const submittedAt = asStr(obj.submittedAt, 40);
    const dateStr = extractDateISO(obj.date) || extractDateISO(submittedAt);
    const { count: lineCount, summary: lineSummary } = summarizeRecordLines(obj.lines);

    matchingRecords.push({
      sortKey: `${awaitingPm ? '1' : '0'}:${submittedAt || dateStr || '0000-00-00'}`,
      record: {
        id: asStr(obj.id, 64),
        reference: asStr(obj.reference, 60),
        date: dateStr,
        requiredDate: extractDateISO(obj.requiredDate),
        project: resolveProjectName(obj.projectId, obj.project || obj.projectName),
        status: status || (awaitingPm ? 'Awaiting PM' : 'Pending'),
        awaitingPm,
        approvalReason: asStr(obj.approvalReason, 160),
        requestedBy: asStr(obj.requestedBy, 80),
        lineCount,
        lineSummary,
        submittedAt,
      },
    });
  }

  matchingRecords.sort((a, b) => b.sortKey.localeCompare(a.sortKey));
  const awaitingPmCount = matchingRecords.length;
  const awaitingPmRecords = matchingRecords.slice(0, 30).map((entry) => entry.record);

  // 4. Stock-all (low stock where total <= minimum + transfersWaiting)
  const stockAll = raw.stockAll ? asRecord(raw.stockAll) : null;
  const stockAsOf = stockAll ? asStr(stockAll.asOf, 40) : '';
  const rawTransfersWaiting = stockAll?.transfersWaiting;
  const transfersWaiting = Array.isArray(rawTransfersWaiting)
    ? rawTransfersWaiting.length
    : Math.max(0, Math.round(asNum(rawTransfersWaiting, 0)));

  const lowStockMaterials: ErpDigestLowStockItem[] = [];
  if (stockAll) {
    for (const m of asArray(stockAll.materials)) {
      const obj = asRecord(m);
      const total = asNum(obj.total, NaN);
      const minimum = asNum(obj.minimum, NaN);
      if (!Number.isFinite(total) || !Number.isFinite(minimum)) continue;
      if (total > minimum) continue;

      const sitesObj = asRecord(obj.sites);
      const affectedSites = Object.entries(sitesObj)
        .filter(([, qty]) => asNum(qty, 0) <= minimum || asNum(qty, 0) === 0)
        .slice(0, 5)
        .map(([siteKey]) => resolveProjectName(siteKey, siteKey));

      lowStockMaterials.push({
        key: asStr(obj.key, 60),
        name: asStr(obj.name, 90) || asStr(obj.key, 60),
        unit: asStr(obj.unit, 20),
        category: asStr(obj.category, 40),
        total,
        minimum,
        siteCount: Math.max(0, Math.round(asNum(obj.siteCount, Object.keys(sitesObj).length))),
        affectedSites,
      });
    }
    lowStockMaterials.sort((a, b) => a.total - a.minimum - (b.total - b.minimum));
  }
  const lowStockCount = lowStockMaterials.length;

  // 5. Notifications (unread or unacknowledged; prioritize high-priority, cap at 20)
  const rawNotifications = asArray(raw.notifications);
  let unreadNotificationsCount = 0;
  const candidateNotifications: Array<{ score: number; createdAt: string; item: ErpDigestNotification }> = [];

  for (const n of rawNotifications) {
    const obj = asRecord(n);
    const readAt = obj.readAt ? asStr(obj.readAt, 40) : null;
    const acknowledgedAt = obj.acknowledgedAt ? asStr(obj.acknowledgedAt, 40) : null;
    const isUnread = !readAt;
    const isUnacked = !acknowledgedAt;
    if (isUnread) unreadNotificationsCount++;

    const highPriority = isHighPriorityNotification(obj);
    if (!isUnread && !(isUnacked && highPriority)) continue;

    const createdAt = asStr(obj.createdAt, 40);
    candidateNotifications.push({
      score: (highPriority ? 4 : 0) + (isUnread ? 2 : 0) + (isUnacked ? 1 : 0),
      createdAt,
      item: {
        id: asStr(obj.id, 64),
        type: asStr(obj.type, 50),
        title: asStr(obj.title, 120),
        body: asStr(obj.body, 180),
        project: resolveProjectName(obj.projectId),
        priority: asStr(obj.priority, 30) || 'normal',
        readAt,
        acknowledgedAt,
        createdAt,
      },
    });
  }

  candidateNotifications.sort((a, b) => {
    if (b.score !== a.score) return b.score - a.score;
    return b.createdAt.localeCompare(a.createdAt);
  });
  const notifications = candidateNotifications.slice(0, 20).map((entry) => entry.item);

  // 6. Weekly reports (sent back)
  const sentBackWeeklyReports: ErpDigestWeeklyReport[] = [];
  for (const w of asArray(raw.weeklyReports)) {
    const obj = asRecord(w);
    const status = asStr(obj.status, 40);
    const sentBack = Boolean(obj.sentBack) || /sent.?back|returned|reject/i.test(status);
    if (!sentBack) continue;
    sentBackWeeklyReports.push({
      id: asStr(obj.id, 64),
      project: resolveProjectName(obj.projectId, obj.project),
      engineer: asStr(obj.engineer, 60),
      start: extractDateISO(obj.start),
      end: extractDateISO(obj.end),
      status: status || 'Sent Back',
      sentBack: true,
      sentAt: asStr(obj.sentAt, 40),
    });
  }

  // 7. Pending verifications
  const pendingVerifications: ErpDigestVerification[] = [];
  for (const v of asArray(raw.verification)) {
    const obj = asRecord(v);
    const status = asStr(obj.status, 40);
    if (!isPendingApprovalStatus(status)) continue;
    pendingVerifications.push({
      id: asStr(obj.id, 64),
      summary: asStr(obj.summary || obj.name, 160),
      date: extractDateISO(obj.date),
      project: resolveProjectName(obj.projectId),
      status: status || 'Pending',
      createdByName: asStr(obj.createdByName || obj.name, 80),
    });
  }

  // 8. Pending leave requests
  const leaveObj = raw.leave ? asRecord(raw.leave) : {};
  const pendingLeaves: ErpDigestLeave[] = [];
  for (const l of asArray(leaveObj.rows)) {
    const obj = asRecord(l);
    const status = asStr(obj.status, 40);
    if (!/pending|awaiting|requested/i.test(status) && status !== '') continue;
    pendingLeaves.push({
      id: asStr(obj.id, 64),
      name: asStr(obj.name, 80),
      status: status || 'Pending',
      from: extractDateISO(obj.from),
      to: extractDateISO(obj.to),
      days: asNum(obj.days, 0),
      reason: asStr(obj.reason, 120),
      note: asStr(obj.note, 120),
    });
  }

  // 9. Manager attendance summary
  const attObj = raw.managerAttendance ? asRecord(raw.managerAttendance) : {};
  const attToday = extractDateISO(attObj.today) || snapshotDate;
  const attRows = asArray(attObj.rows);
  let presentCount = 0;
  let absentCount = 0;
  let pendingCount = 0;
  const unconfirmedNames: string[] = [];

  for (const row of attRows) {
    const obj = asRecord(row);
    const rowDate = extractDateISO(obj.date);
    if (rowDate && rowDate !== attToday) continue;
    const status = asStr(obj.status, 40).toLowerCase();
    const confirmedBy = asStr(obj.confirmedBy, 60);
    if (/present|checked.?in|on.?site/.test(status)) presentCount++;
    else if (/absent|leave|off/.test(status)) absentCount++;
    else pendingCount++;
    if (!confirmedBy && unconfirmedNames.length < 10) {
      const name = asStr(obj.name, 60);
      if (name) unconfirmedNames.push(name);
    }
  }

  return {
    snapshotDate,
    stockAsOf,
    metrics: {
      activeProjects: activeProjects.length,
      todayReportsCount,
      awaitingPmCount,
      lowStockCount,
      transfersWaiting,
      pendingLeaveCount: pendingLeaves.length,
      pendingVerificationsCount: pendingVerifications.length,
      unreadNotificationsCount,
      missingReportsCount: missingTodayReports.length,
    },
    activeProjects: activeProjects.slice(0, 40),
    reports,
    lastSiteReports: lastSiteReports
      .sort((a, b) => {
        const aProb = a.problems ? 1 : 0;
        const bProb = b.problems ? 1 : 0;
        if (bProb !== aProb) return bProb - aProb;
        return (b.daysSinceLastReport ?? 0) - (a.daysSinceLastReport ?? 0);
      })
      .slice(0, 30),
    missingTodayReports: missingTodayReports.slice(0, 40),
    sevenDayTrends,
    awaitingPmRecords,
    lowStockMaterials: lowStockMaterials.slice(0, 40),
    transfersWaiting,
    notifications,
    sentBackWeeklyReports: sentBackWeeklyReports.slice(0, 20),
    pendingVerifications: pendingVerifications.slice(0, 30),
    pendingLeaves: pendingLeaves.slice(0, 25),
    attendanceToday: {
      today: attToday,
      totalRows: attRows.length,
      presentCount,
      absentCount,
      pendingCount,
      unconfirmedNames,
    },
    warnings,
  };
}

async function fetchJsonWithTimeout<T>(
  url: string,
  init: RequestInit,
  timeoutMs: number
): Promise<{ ok: boolean; status: number; headers: Headers; data: T | null; error?: string }> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const resp = await fetch(url, {
      ...init,
      signal: controller.signal,
    });
    if (!resp.ok) {
      return {
        ok: false,
        status: resp.status,
        headers: resp.headers,
        data: null,
        error: `HTTP ${resp.status}`,
      };
    }
    const data = (await resp.json()) as T;
    return {
      ok: true,
      status: resp.status,
      headers: resp.headers,
      data,
    };
  } catch (err) {
    const isAbort = err instanceof Error && err.name === 'AbortError';
    return {
      ok: false,
      status: isAbort ? 504 : 502,
      headers: new Headers(),
      data: null,
      error: isAbort
        ? `Timed out after ${Math.round(timeoutMs / 1000)}s`
        : err instanceof Error
          ? err.message
          : 'Network error',
    };
  } finally {
    clearTimeout(timer);
  }
}

async function fetchRawWithTimeout(
  url: string,
  init: RequestInit,
  timeoutMs: number
): Promise<{ ok: boolean; status: number; headers: Headers; text: string }> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const resp = await fetch(url, {
      ...init,
      signal: controller.signal,
    });
    const text = resp.status === 204 ? '' : await resp.text().catch(() => '');
    return {
      ok: resp.ok,
      status: resp.status,
      headers: resp.headers,
      text,
    };
  } catch {
    return {
      ok: false,
      status: 0,
      headers: new Headers(),
      text: '',
    };
  } finally {
    clearTimeout(timer);
  }
}

/**
 * Authenticates via Laravel Sanctum cookie login (with CSRF cookie handshake)
 * and fetches all 7 read-only Jadan ERP endpoints in parallel.
 */
export async function fetchJadanErpRawPayloads(
  config: ErpConfig
): Promise<ErpRawPayloads> {
  const baseHeaders: Record<string, string> = {
    Accept: 'application/json',
    Origin: config.baseUrl,
    Referer: `${config.baseUrl}/`,
    'X-Requested-With': 'XMLHttpRequest',
  };

  const cookieJar = new Map<string, string>();
  let metaCsrfToken: string | null = null;

  // Step A0: Laravel Sanctum CSRF cookie handshake (prevents HTTP 419 Page Expired)
  const csrfRes = await fetchRawWithTimeout(
    `${config.baseUrl}/sanctum/csrf-cookie`,
    {
      method: 'GET',
      headers: baseHeaders,
      redirect: 'manual',
    },
    5_000
  );
  mergeCookiesFromResponse(cookieJar, csrfRes.headers);

  // Fallback: if /sanctum/csrf-cookie wasn't available or didn't set XSRF-TOKEN,
  // prime the session & optional <meta name="csrf-token"> from the root HTML page.
  if (!getXsrfTokenFromCookieJar(cookieJar)) {
    const rootRes = await fetchRawWithTimeout(
      `${config.baseUrl}/`,
      {
        method: 'GET',
        headers: {
          Accept: 'text/html,application/xhtml+xml,application/json',
          Origin: config.baseUrl,
          Referer: `${config.baseUrl}/`,
        },
        redirect: 'manual',
      },
      5_000
    );
    mergeCookiesFromResponse(cookieJar, rootRes.headers);
    if (rootRes.text) {
      metaCsrfToken = extractMetaCsrfToken(rootRes.text);
    }
  }

  // Step A1: Sanctum cookie login
  const buildAuthHeaders = (extra?: Record<string, string>): Record<string, string> => {
    const headers: Record<string, string> = {
      ...baseHeaders,
      ...extra,
    };
    const cookieStr = formatCookieHeader(cookieJar);
    if (cookieStr) headers.Cookie = cookieStr;
    const xsrfToken = getXsrfTokenFromCookieJar(cookieJar);
    if (xsrfToken) headers['X-XSRF-TOKEN'] = xsrfToken;
    if (metaCsrfToken) headers['X-CSRF-TOKEN'] = metaCsrfToken;
    return headers;
  };

  const loginRes = await fetchJsonWithTimeout<Record<string, unknown>>(
    `${config.baseUrl}/api/auth/login`,
    {
      method: 'POST',
      headers: buildAuthHeaders({ 'Content-Type': 'application/json' }),
      body: JSON.stringify({
        email: config.email,
        password: config.password,
      }),
      redirect: 'manual',
    },
    ERP_LOGIN_TIMEOUT_MS
  );

  if (!loginRes.ok) {
    let message: string;
    if (loginRes.status === 419) {
      message =
        'Jadan ERP rejected login with HTTP 419 (CSRF token mismatch). Verify ERP_URL matches the exact domain and /sanctum/csrf-cookie is reachable.';
    } else if (loginRes.status === 401 || loginRes.status === 403 || loginRes.status === 422) {
      message = `Jadan ERP authentication failed (${loginRes.error || loginRes.status}). Check ERP_USER and ERP_PASS.`;
    } else {
      message = `Jadan ERP login request failed (${loginRes.error || loginRes.status}).`;
    }
    const err = new Error(message) as Error & { status?: number };
    err.status = loginRes.status === 401 || loginRes.status === 403 ? 502 : loginRes.status;
    throw err;
  }

  // Merge post-login cookies (Laravel regenerates session + XSRF-TOKEN after login)
  mergeCookiesFromResponse(cookieJar, loginRes.headers);
  const cookieHeader = formatCookieHeader(cookieJar);
  if (!cookieHeader) {
    const err = new Error(
      'Jadan ERP login succeeded but returned no session cookie headers.'
    ) as Error & { status?: number };
    err.status = 502;
    throw err;
  }

  // Step B: Parallel read-only GETs
  const readHeaders = buildAuthHeaders();

  const getEndpoint = <T>(endpointPath: string) =>
    fetchJsonWithTimeout<T>(
      `${config.baseUrl}${endpointPath}`,
      {
        method: 'GET',
        headers: readHeaders,
      },
      ERP_FETCH_TIMEOUT_MS
    );

  const [
    stateRes,
    stockAllRes,
    notificationsRes,
    weeklyReportsRes,
    verificationRes,
    leaveRes,
    attendanceRes,
  ] = await Promise.all([
    getEndpoint<Record<string, unknown>>('/api/state'),
    getEndpoint<Record<string, unknown>>('/api/stock-all'),
    getEndpoint<unknown[]>('/api/notifications'),
    getEndpoint<unknown[]>('/api/weekly-reports'),
    getEndpoint<unknown[]>('/api/verification'),
    getEndpoint<Record<string, unknown>>('/api/leave'),
    getEndpoint<Record<string, unknown>>('/api/manager-attendance'),
  ]);

  if (!stateRes.ok || !stateRes.data) {
    const err = new Error(
      `Failed to read Jadan ERP /api/state (${stateRes.error || stateRes.status}).`
    ) as Error & { status?: number };
    err.status = stateRes.status || 502;
    throw err;
  }

  const warnings: string[] = [];
  if (!stockAllRes.ok) warnings.push(`/api/stock-all: ${stockAllRes.error || stockAllRes.status}`);
  if (!notificationsRes.ok) warnings.push(`/api/notifications: ${notificationsRes.error || notificationsRes.status}`);
  if (!weeklyReportsRes.ok) warnings.push(`/api/weekly-reports: ${weeklyReportsRes.error || weeklyReportsRes.status}`);
  if (!verificationRes.ok) warnings.push(`/api/verification: ${verificationRes.error || verificationRes.status}`);
  if (!leaveRes.ok) warnings.push(`/api/leave: ${leaveRes.error || leaveRes.status}`);
  if (!attendanceRes.ok) warnings.push(`/api/manager-attendance: ${attendanceRes.error || attendanceRes.status}`);

  return {
    state: stateRes.data,
    stockAll: stockAllRes.ok ? stockAllRes.data : null,
    notifications: notificationsRes.ok ? notificationsRes.data : null,
    weeklyReports: weeklyReportsRes.ok ? weeklyReportsRes.data : null,
    verification: verificationRes.ok ? verificationRes.data : null,
    leave: leaveRes.ok ? leaveRes.data : null,
    managerAttendance: attendanceRes.ok ? attendanceRes.data : null,
    warnings,
  };
}
