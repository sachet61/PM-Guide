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
  documentsCount?: number;
  issueCompletionCount?: number;
}

export interface ErpProjectPhase {
  name: string;
  status: string;
  progress?: number;
  startDate?: string;
  targetDate?: string;
  completedDate?: string;
}

export interface ErpDigestDocument {
  id: string;
  project: string;
  name: string;
  category: string;
  kind: string;
  status: string;
  version: string;
  note: string;
  uploadedAt: string;
  createdByName: string;
}

export interface ErpIssueCompletionRecord {
  id: string;
  reference: string;
  kind: string;
  project: string;
  status: string;
  date: string;
  summary: string;
  reportedBy: string;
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
  client?: string;
  description?: string;
  projectType?: string;
  constructionMonths?: number;
  signedDate?: string;
  startDate?: string;
  includedObligations?: string[];
  phases?: ErpProjectPhase[];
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

export interface ErpManpowerBreakdown {
  total?: number;
  skilled?: number;
  unskilled?: number;
  details: string;
}

export interface ErpSiteReportEntry {
  id: string;
  date: string;
  daysSinceSnapshot: number | null;
  status: string;
  weather: string;
  manpowerNote: string;
  manpower?: ErpManpowerBreakdown;
  workCompleted: string[];
  workPlanToday: string[];
  workPlanTomorrow: string[];
  materialStock: string[];
  receivedItems: string[];
  consumedItems: string[];
  requirementItems: string[];
  receivedSummary: string;
  consumedSummary: string;
  problems: string;
  decisions: string;
  reviewNote: string;
  rawFallbackText?: string;
}

export interface ErpSiteAnalysisChecklistItem {
  source: 'SOP' | 'AI Advice';
  sopCode?: string;
  text: string;
}

export interface ErpSiteAnalysisWatchOut {
  source: 'SOP' | 'AI Advice';
  text: string;
}

export interface ErpSiteMaterialCheck {
  status: 'Sufficient' | 'Tight' | 'Shortage' | 'Unknown';
  summary: string;
  keyQuantities: string[];
}

export interface ErpSiteConcreteDetected {
  detected: boolean;
  elementType?: 'Slab' | 'Staircase' | 'Column/Beam' | 'Wall/Plaster' | 'Beam-Wall Joint';
  elementLabel?: string;
  estimatedCastDate?: string;
  summary: string;
}

export interface ErpSiteSuggestedAction {
  type: ErpSuggestedActionType;
  title: string;
  reason?: string;
  blockerCategory?: 'Drawing' | 'Material' | 'Machine' | 'Safety' | 'Client' | 'Neighbor' | 'General';
  elementType?: 'Slab' | 'Staircase' | 'Column/Beam' | 'Wall/Plaster' | 'Beam-Wall Joint';
  elementLabel?: string;
  castDate?: string;
}

export interface ErpSiteAnalysis {
  project: string;
  siteId: string;
  engineer: string;
  location: string;
  analyzedAt: string;
  modelUsed: string;
  sourceReportDates: string[];
  latestReportDate: string | null;
  daysSinceLastReport: number | null;
  isTodayDsrMissing: boolean;
  shiftedInterpretation: string;
  headline: string;
  priorityTag: ErpDispatchPriority;
  stageSummary: string;
  matchedSopCodes: string[];
  concreteDetected: ErpSiteConcreteDetected;
  materialCheck: ErpSiteMaterialCheck;
  checklist: ErpSiteAnalysisChecklistItem[];
  watchOuts: ErpSiteAnalysisWatchOut[];
  engineerDirective: string;
  suggestedActions: ErpSiteSuggestedAction[];
}

export interface ErpDigestLastSiteReport {
  project: string;
  code: string;
  location?: string;
  engineer: string;
  lastReportDate: string;
  daysSinceLastReport: number | null;
  isTodayMissing?: boolean;
  status: string;
  weather: string;
  manpowerNote: string;
  manpower?: ErpManpowerBreakdown;
  workItems: string[];
  workPlanToday?: string[];
  workPlanTomorrow?: string[];
  materialStock?: string[];
  receivedItems?: string[];
  consumedItems?: string[];
  receivedSummary: string;
  consumedSummary: string;
  requirementItems: string[];
  problems: string;
  decisions: string;
  reviewNote: string;
  rawFallbackText?: string;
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

export type ErpPinSource = 'Auto-ERP' | 'Auto-WhatsApp' | 'Manual';

export interface ErpAppointmentPin {
  id: string;
  engineer: string;
  project: string;
  timeSlot: string;
  startTime: string;
  endTime: string;
  reason: string;
  source: ErpPinSource;
}

export type ErpDispatchPriority =
  | 'Concrete Pour'
  | 'Hold Point'
  | 'Pinned'
  | 'Blocker'
  | 'Stale DSR'
  | 'Routine QC';

export interface ErpDispatchSlot {
  id: string;
  startTime: string;
  endTime: string;
  project: string;
  siteId: string;
  location: string;
  visitReason: string;
  priorityTag: ErpDispatchPriority;
  sourceReportDate: string | null;
  daysSinceLastReport: number | null;
  isUsingStaleReport: boolean;
  isTodayDsrMissing: boolean;
  sopCodes: string[];
  dutyChecklist: string[];
  considerations: string[];
  isPinned: boolean;
  pinSource?: ErpPinSource;
}

export interface ErpEngineerDispatch {
  engineer: string;
  locationClusters: string[];
  assignedSites: string[];
  missingReports: string[];
  pinnedCount: number;
  slots: ErpDispatchSlot[];
  whatsappSchedule: string;
}

export const ERP_PARSER_VERSION = 4;

export interface ErpReportDiagnostics {
  parserVersion?: number;
  reportSource: string;
  stateTopLevelKeys: string[];
  totalRawReports: number;
  reportsWithDate: number;
  reportsMatchedToday: number;
  unmatchedReportCount: number;
  unmatchedProjectLabels: string[];
  statusCounts: Record<string, number>;
  sampleReportKeys: string[];
  detectedNextDayPlanKeys?: string[];
  bsDatesConvertedOrSkipped?: number;
  fallbackEndpointUsed?: string;
  latestReportDateSeen: string | null;
}

export interface ErpPmBriefing {
  redFlags: ErpRedFlag[];
  sitePlans?: ErpSitePlan[];
  engineerDispatches?: ErpEngineerDispatch[];
  pinnedAppointments?: ErpAppointmentPin[];
  engineerDirectives: ErpEngineerDirective[];
  tomorrowEngineerDispatches?: ErpEngineerDispatch[];
  tomorrowEngineerDirectives?: ErpEngineerDirective[];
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
  siteReportHistories?: Record<string, ErpSiteReportEntry[]>;
  siteAnalyses?: Record<string, ErpSiteAnalysis>;
  missingTodayReports?: ErpDigestMissingReport[];
  sevenDayTrends?: ErpDigestProjectTrend[];
  reportDiagnostics?: ErpReportDiagnostics;
  pinnedAppointments?: ErpAppointmentPin[];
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
  documents?: ErpDigestDocument[];
  issueCompletionRecords?: ErpIssueCompletionRecord[];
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
  fallbackReports?: unknown[] | null;
  fallbackReportEndpoint?: string;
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

function isLikelyBikramSambatDate(val: unknown): boolean {
  const s = asStr(val, 60);
  if (!s) return false;
  if (/\bBS\b/i.test(s)) return true;
  const ymd = /^(\d{4})[-/.](\d{1,2})[-/.](\d{1,2})/.exec(s);
  if (ymd) {
    const y = Number(ymd[1]);
    return y >= 2050 && y <= 2150;
  }
  const dmy = /^(\d{1,2})[-/.](\d{1,2})[-/.](\d{4})/.exec(s);
  if (dmy) {
    const y = Number(dmy[3]);
    return y >= 2050 && y <= 2150;
  }
  return false;
}

function extractDateISO(val: unknown, options?: { maxAdYear?: number }): string {
  const maxAdYear = options?.maxAdYear ?? 2049;
  if (typeof val === 'number' && Number.isFinite(val)) {
    const ms = val > 1_000_000_000_000 ? val : val > 1_000_000_000 ? val * 1000 : NaN;
    if (Number.isFinite(ms)) {
      const d = new Date(ms);
      if (!Number.isNaN(d.getTime())) return d.toISOString().slice(0, 10);
    }
    return '';
  }
  const s = asStr(val, 60);
  if (!s) return '';
  // Never treat Bikram Sambat (e.g. "2083-09-16 BS") as Gregorian AD!
  if (/\bBS\b/i.test(s)) return '';
  // ISO YYYY-MM-DD or YYYY/MM/DD or YYYY.MM.DD (with optional timestamp)
  const ymd = /^(\d{4})[-/.](\d{1,2})[-/.](\d{1,2})/.exec(s);
  if (ymd) {
    const y = Number(ymd[1]);
    const m = Number(ymd[2]);
    const d = Number(ymd[3]);
    if (y >= 2000 && y <= maxAdYear && m >= 1 && m <= 12 && d >= 1 && d <= 31) {
      return `${String(y).padStart(4, '0')}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
    }
    return '';
  }
  // DD/MM/YYYY or DD-MM-YYYY
  const dmy = /^(\d{1,2})[-/.](\d{1,2})[-/.](\d{4})/.exec(s);
  if (dmy) {
    const d = Number(dmy[1]);
    const m = Number(dmy[2]);
    const y = Number(dmy[3]);
    if (y >= 2000 && y <= maxAdYear && m >= 1 && m <= 12 && d >= 1 && d <= 31) {
      return `${String(y).padStart(4, '0')}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
    }
    return '';
  }
  // Fallback Date.parse for textual dates like "Dec 31, 2026"
  if (/[a-zA-Z]/.test(s)) {
    const parsedMs = Date.parse(s);
    if (Number.isFinite(parsedMs)) {
      const iso = new Date(parsedMs).toISOString().slice(0, 10);
      const y = Number(iso.slice(0, 4));
      if (y >= 2000 && y <= maxAdYear) return iso;
    }
  }
  return '';
}

function extractArrayFromMaybeMap(val: unknown): unknown[] {
  if (Array.isArray(val)) return val;
  if (val && typeof val === 'object') {
    const values = Object.values(val as Record<string, unknown>);
    if (values.length > 0 && values.every((v) => v && typeof v === 'object')) {
      return values;
    }
  }
  return [];
}

function extractReportCandidates(
  state: Record<string, unknown>,
  workspace: Record<string, unknown>,
  fallbackReports?: unknown[] | null,
  fallbackEndpoint?: string
): { source: string; items: unknown[] } {
  const candidates: Array<{ source: string; val: unknown }> = [
    { source: 'state.reports', val: state.reports },
    { source: 'state.dailyReports', val: state.dailyReports },
    { source: 'state.daily_reports', val: state.daily_reports },
    { source: 'state.dsrs', val: state.dsrs },
    { source: 'state.dsr', val: state.dsr },
    { source: 'workspace.reports', val: workspace.reports },
    { source: 'workspace.dailyReports', val: workspace.dailyReports },
    { source: 'workspace.daily_reports', val: workspace.daily_reports },
    { source: 'workspace.dsrs', val: workspace.dsrs },
  ];
  for (const c of candidates) {
    const list = extractArrayFromMaybeMap(c.val);
    if (list.length > 0) {
      return { source: c.source, items: list };
    }
  }
  if (Array.isArray(fallbackReports) && fallbackReports.length > 0) {
    return { source: fallbackEndpoint || 'fallback-endpoint', items: fallbackReports };
  }
  return { source: 'none', items: [] };
}

function normalizeStatusBucket(rawStatus: string): string {
  const s = rawStatus.trim().toLowerCase();
  if (!s) return 'Unspecified';
  if (/draft/.test(s)) return 'Draft';
  if (/approv|verif/.test(s)) return 'Approved';
  if (/sent.?back|return|reject|revis/.test(s)) return 'Sent Back';
  if (/submit|pending|review|await|open/.test(s)) return 'Submitted';
  return rawStatus.trim().slice(0, 24);
}

function isDeletedReport(obj: Record<string, unknown>): boolean {
  if (obj.deleted === true || obj.isDeleted === true || obj.is_deleted === true) return true;
  const st = asStr(obj.status, 40).toLowerCase();
  return /^(deleted|cancelled|canceled|archived)$/.test(st);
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

function trimLabelWordBoundary(raw: string, maxLen: number): string {
  const clean = raw.replace(/\s+/g, ' ').trim();
  if (clean.length <= maxLen) return clean;
  const slice = clean.slice(0, Math.max(1, maxLen - 1));
  const lastSpace = slice.lastIndexOf(' ');
  const cut = lastSpace >= Math.floor(maxLen * 0.5) ? slice.slice(0, lastSpace) : slice;
  return `${cut.replace(/[,;:.\-–—\s]+$/, '')}…`;
}

function isPopulatedValue(val: unknown): boolean {
  if (val === null || val === undefined || val === false) return false;
  if (typeof val === 'string') return val.trim().length > 0;
  if (Array.isArray(val)) return val.length > 0;
  if (typeof val === 'object') return Object.keys(val as Record<string, unknown>).length > 0;
  return true;
}

function firstNonEmptyValue(...candidates: unknown[]): unknown {
  for (const c of candidates) {
    if (isPopulatedValue(c)) return c;
  }
  return undefined;
}

function combineDistinctText(maxLen: number, ...candidates: unknown[]): string {
  const seen = new Set<string>();
  const parts: string[] = [];
  for (const c of candidates) {
    const t = compactValueToText(c, maxLen);
    if (!t) continue;
    const norm = t.toLowerCase().replace(/\s+/g, ' ').trim();
    if (!norm || seen.has(norm)) continue;
    seen.add(norm);
    parts.push(t);
  }
  return trimLabelWordBoundary(parts.join(' · '), maxLen);
}

function formatSingleReportRow(entry: unknown, maxLen = 220): string {
  if (typeof entry === 'string') return trimLabelWordBoundary(entry, maxLen);
  if (!entry || typeof entry !== 'object') return '';
  const obj = asRecord(entry);
  const rawLabel =
    obj.item ||
    obj.material ||
    obj.work ||
    obj.task ||
    obj.activity ||
    obj.description ||
    obj.detail ||
    obj.details ||
    obj.name ||
    obj.title ||
    obj.particulars ||
    obj.plannedWork ||
    obj.target ||
    obj.summary ||
    obj.text ||
    obj.note ||
    obj.remark ||
    obj.remarks;
  const label = typeof rawLabel === 'string'
    ? trimLabelWordBoundary(rawLabel, maxLen)
    : asStr(rawLabel, maxLen);
  const qty = asStr(obj.qty ?? obj.quantity ?? obj.receivedQty ?? obj.consumedQty ?? obj.amount, 20);
  const unit = asStr(obj.unit || obj.uom, 12);
  const status = asStr(obj.status || obj.progress || obj.location, 32);
  const parts: string[] = [];
  if (label) parts.push(label);
  if (qty) parts.push(`${qty}${unit ? ` ${unit}` : ''}`);
  if (status && (!label || !label.toLowerCase().includes(status.toLowerCase()))) {
    parts.push(`(${status})`);
  }
  return trimLabelWordBoundary(parts.join(' '), maxLen);
}

function extractRowLabelList(val: unknown, maxItems = 10, maxItemLen = 220): string[] {
  if (!val) return [];
  if (typeof val === 'string') {
    const trimmed = val.trim();
    return trimmed ? [trimLabelWordBoundary(trimmed, maxItemLen)] : [];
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

function extractManpowerBreakdown(obj: Record<string, unknown>): {
  manpowerNote: string;
  manpower?: ErpManpowerBreakdown;
} {
  const rawMp = obj.manpower ?? obj.manpowerBreakdown ?? obj.manpower_breakdown ?? obj.labor;
  const noteStr = asStr(obj.manpowerNote ?? obj.manpower_note ?? obj.laborSummary ?? obj.labourSummary, 160);
  if (rawMp && typeof rawMp === 'object' && !Array.isArray(rawMp)) {
    const mpObj = asRecord(rawMp);
    const total = Number.isFinite(Number(mpObj.total)) ? Number(mpObj.total) : undefined;
    const skilled = Number.isFinite(Number(mpObj.skilled)) ? Number(mpObj.skilled) : undefined;
    const unskilled = Number.isFinite(Number(mpObj.unskilled)) ? Number(mpObj.unskilled) : undefined;
    const details = asStr(mpObj.details ?? mpObj.note ?? mpObj.summary ?? noteStr, 140);
    const parts: string[] = [];
    if (total !== undefined) parts.push(`Total ${total}`);
    if (skilled !== undefined) parts.push(`Skilled ${skilled}`);
    if (unskilled !== undefined) parts.push(`Unskilled ${unskilled}`);
    if (details) parts.push(details);
    return {
      manpowerNote: parts.join(' · ').slice(0, 160),
      manpower: {
        ...(total !== undefined ? { total } : {}),
        ...(skilled !== undefined ? { skilled } : {}),
        ...(unskilled !== undefined ? { unskilled } : {}),
        details,
      },
    };
  }
  const directSkilled = Number(obj.skilled ?? obj.skilledCount ?? obj.skilled_count);
  const directUnskilled = Number(obj.unskilled ?? obj.unskilledCount ?? obj.unskilled_count);
  const directTotal = Number(
    obj.manpowerTotal ?? obj.manpower_total ?? (typeof rawMp === 'number' || typeof rawMp === 'string' ? rawMp : NaN)
  );
  const hasNums =
    Number.isFinite(directTotal) || Number.isFinite(directSkilled) || Number.isFinite(directUnskilled);
  const rawStr = typeof rawMp === 'string' ? rawMp.trim().slice(0, 160) : '';
  const combinedNote = noteStr || rawStr || (hasNums ? [
    Number.isFinite(directTotal) ? `Total ${directTotal}` : '',
    Number.isFinite(directSkilled) ? `Skilled ${directSkilled}` : '',
    Number.isFinite(directUnskilled) ? `Unskilled ${directUnskilled}` : '',
  ].filter(Boolean).join(' · ') : '');

  if (hasNums) {
    return {
      manpowerNote: combinedNote.slice(0, 160),
      manpower: {
        ...(Number.isFinite(directTotal) ? { total: directTotal } : {}),
        ...(Number.isFinite(directSkilled) ? { skilled: directSkilled } : {}),
        ...(Number.isFinite(directUnskilled) ? { unskilled: directUnskilled } : {}),
        details: noteStr || (typeof rawMp === 'string' && !Number.isFinite(Number(rawMp)) ? rawMp.slice(0, 120) : ''),
      },
    };
  }
  return { manpowerNote: combinedNote.slice(0, 160) };
}

function extractFlexibleLineItems(val: unknown, maxItems = 14, maxItemLen = 220): string[] {
  if (!val) return [];
  if (typeof val === 'string') {
    return val
      .split(/\r?\n|;+/)
      .map((s) => s.trim())
      .filter(Boolean)
      .slice(0, maxItems)
      .map((s) => trimLabelWordBoundary(s, maxItemLen));
  }
  if (Array.isArray(val)) {
    return extractRowLabelList(val, maxItems, maxItemLen);
  }
  if (typeof val === 'object') {
    // Handle nested objects containing arrays (e.g., { items: [...], rows: [...] })
    // AND object maps like { "OPC cement": "19.5 bags", "Sand": "3 tip" }
    const entries: string[] = [];
    for (const [k, v] of Object.entries(val as Record<string, unknown>)) {
      if (v === null || v === undefined || v === '') continue;
      if (Array.isArray(v)) {
        const subItems = extractRowLabelList(v, maxItems - entries.length, maxItemLen);
        for (const s of subItems) {
          entries.push(s);
          if (entries.length >= maxItems) break;
        }
      } else if (typeof v === 'object') {
        const sub = formatSingleReportRow(v, maxItemLen);
        if (sub) {
          entries.push(sub.includes(k) ? sub : trimLabelWordBoundary(`${k}: ${sub}`, maxItemLen));
        } else {
          const deep = extractFlexibleLineItems(v, maxItems - entries.length, maxItemLen);
          for (const d of deep) {
            entries.push(d);
            if (entries.length >= maxItems) break;
          }
        }
      } else {
        const vs = String(v).trim();
        if (vs) entries.push(trimLabelWordBoundary(`${k} = ${vs}`, maxItemLen));
      }
      if (entries.length >= maxItems) break;
    }
    return entries;
  }
  return [];
}

function extractNumberedReportSectionLines(
  text: string,
  headingPattern: RegExp,
  maxItems = 12,
  maxItemLen = 220
): string[] {
  if (!text) return [];
  const lines = text.split(/\r?\n/);
  const out: string[] = [];
  let capturing = false;
  for (const rawLine of lines) {
    const trimmed = rawLine.trim();
    if (!trimmed) continue;
    const isNumberedHeading = /^\d+\.\s+/.test(trimmed);
    if (isNumberedHeading) {
      if (headingPattern.test(trimmed)) {
        capturing = true;
        const inline = trimmed.replace(/^\d+\.\s*[^:=]+[:=]\s*/, '');
        if (inline && inline !== trimmed && inline.length > 2) {
          out.push(trimLabelWordBoundary(inline, maxItemLen));
        }
        continue;
      }
      if (capturing) break;
    } else if (headingPattern.test(trimmed) && trimmed.length <= 60) {
      capturing = true;
      continue;
    } else if (capturing) {
      const cleaned = trimmed
        .replace(/^(?:[ivxIVX]+\.|[-•*])\s*/, '')
        .trim();
      if (cleaned.length >= 2) {
        out.push(trimLabelWordBoundary(cleaned, maxItemLen));
        if (out.length >= maxItems) break;
      }
    }
  }
  return out;
}

function extractSectionArrayItems(
  obj: Record<string, unknown>,
  headingPattern: RegExp,
  maxItems = 12,
  maxItemLen = 220
): string[] {
  const out: string[] = [];
  for (const key of ['sections', 'blocks', 'entries', 'items', 'rows', 'content']) {
    const arr = obj[key];
    if (!Array.isArray(arr)) continue;
    for (const el of arr) {
      if (!el || typeof el !== 'object' || Array.isArray(el)) continue;
      const rec = el as Record<string, unknown>;
      const title = asStr(
        rec.title ?? rec.heading ?? rec.label ?? rec.name ?? rec.section ?? rec.header,
        100
      );
      if (!title || !headingPattern.test(title)) continue;
      const body = firstNonEmptyValue(
        rec.items,
        rec.rows,
        rec.lines,
        rec.values,
        rec.list,
        rec.content,
        rec.text,
        rec.body,
        rec.value,
        rec.details
      );
      const parsed = extractFlexibleLineItems(body, maxItems - out.length, maxItemLen);
      for (const p of parsed) {
        out.push(p);
        if (out.length >= maxItems) return out;
      }
    }
  }
  return out;
}

const KNOWN_SKIPPED_FALLBACK_KEYS = new Set([
  'id', 'uuid', '_id', 'projectId', 'project_id', 'siteId', 'site_id', 'code', 'projectCode', 'project_code',
  'project', 'projectName', 'project_name', 'site', 'siteName', 'site_name', 'engineer', 'engineerName', 'engineer_name',
  'date', 'reportDate', 'report_date', 'dsrDate', 'dsr_date', 'entryDate', 'entry_date', 'submittedAt', 'submitted_at',
  'approvedAtPrecise', 'approved_at', 'createdAt', 'created_at', 'updatedAt', 'updated_at', 'deleted', 'isDeleted', 'is_deleted',
  'status', 'approvalStatus', 'reportStatus', 'weather',
  'workItems', 'work_items', 'works', 'workDone', 'work_done', 'workCompleted', 'work_completed', 'workCompletedYesterday', 'work_completed_yesterday', 'completedWork', 'completed_work', 'activities', 'tasks',
  'workPlanToday', 'work_plan_today', 'todayPlan', 'today_plan', 'planToday', 'plan_today', 'todaysPlan', 'plannedToday', 'planForToday', 'workPlanForToday',
  'workPlanTomorrow', 'work_plan_tomorrow', 'tomorrowPlan', 'tomorrow_plan', 'planTomorrow', 'plan_tomorrow', 'tomorrowsPlan', 'plannedTomorrow', 'planForTomorrow', 'workPlanForTomorrow',
  'nextDayPlan', 'next_day_plan', 'nextDayWorkPlan', 'next_day_work_plan', 'nextDayWork', 'next_day_work', 'planForNextDay', 'plan_for_next_day', 'nextDaysPlan', 'next_days_plan', 'nextDayActivity', 'next_day_activity', 'nextDayTarget', 'next_day_target', 'tomorrowWork', 'tomorrow_work', 'workTomorrow', 'work_tomorrow', 'upcomingPlan', 'upcoming_plan', 'nextPlan', 'next_plan',
  'materialStock', 'material_stock', 'stockRows', 'stock_rows', 'stockItems', 'siteStock', 'currentStock', 'materialsStock', 'stock',
  'receivedRows', 'received_rows', 'materialsReceived', 'materials_received', 'receivedYesterday', 'materials_received_yesterday',
  'consumedRows', 'consumed_rows', 'materialsConsumed', 'materials_consumed', 'usedRows',
  'requirementRows', 'requirement_rows', 'requirements',
  'problems', 'issues', 'challenges', 'blockers', 'decisions', 'remarks', 'notes',
  'manpower', 'manpowerNote', 'manpower_note', 'manpowerBreakdown', 'manpower_breakdown', 'labor', 'laborSummary', 'labourSummary',
  'skilled', 'skilledCount', 'skilled_count', 'unskilled', 'unskilledCount', 'unskilled_count', 'manpowerTotal', 'manpower_total',
  'reviewNote', 'review_note', 'pmNote',
  'photos', 'images', 'attachments', 'files', 'signature', 'signatures', 'token', 'cookie', 'password', 'secret', 'apiKey',
]);

function extractRawFallbackText(obj: Record<string, unknown>, maxLen = 1400): string {
  const parts: string[] = [];
  for (const [k, v] of Object.entries(obj)) {
    if (KNOWN_SKIPPED_FALLBACK_KEYS.has(k)) continue;
    if (/photo|image|attachment|file|url|avatar|token|secret|cookie|password|signature|base64/i.test(k)) {
      continue;
    }
    if (v === null || v === undefined || v === '' || v === false) continue;
    if (Array.isArray(v) && v.length === 0) continue;
    let rendered = '';
    if (typeof v === 'string') {
      rendered = v.replace(/https?:\/\/\S+/g, '[link]').replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim();
    } else if (typeof v === 'number' || typeof v === 'boolean') {
      rendered = String(v);
    } else if (Array.isArray(v)) {
      rendered = extractFlexibleLineItems(v, 10, 140).join('; ');
    } else if (typeof v === 'object') {
      rendered = extractFlexibleLineItems(v, 10, 140).join('; ');
    }
    if (!rendered || rendered.length < 2) continue;
    if (rendered.length > 600) {
      const cut = rendered.slice(0, 599);
      const sp = cut.lastIndexOf(' ');
      rendered = `${(sp > 300 ? cut.slice(0, sp) : cut).trim()}…`;
    }
    parts.push(`${k}: ${rendered}`);
    if (parts.join(' | ').length >= maxLen) break;
  }
  return parts.join(' | ').slice(0, maxLen);
}

function scoreReportRichness(e: ErpSiteReportEntry): number {
  return (
    e.workCompleted.length +
    e.workPlanToday.length * 2 +
    e.workPlanTomorrow.length +
    e.materialStock.length +
    e.receivedItems.length +
    e.consumedItems.length +
    e.requirementItems.length +
    (e.problems ? 2 : 0) +
    (e.decisions ? 1 : 0) +
    (e.rawFallbackText ? 1 : 0)
  );
}

const NEXT_DAY_EXPLICIT_KEYS = [
  'workPlanTomorrow',
  'work_plan_tomorrow',
  'tomorrowPlan',
  'tomorrow_plan',
  'planTomorrow',
  'plan_tomorrow',
  'tomorrowsPlan',
  'tomorrows_plan',
  'plannedTomorrow',
  'plannedTomorrowWork',
  'planForTomorrow',
  'plan_for_tomorrow',
  'workPlanForTomorrow',
  'work_for_tomorrow',
  'workForTomorrow',
  'workToBeDoneTomorrow',
  'work_to_be_done_tomorrow',
  'nextDayPlan',
  'next_day_plan',
  'nextDayWorkPlan',
  'next_day_work_plan',
  'nextDayWork',
  'next_day_work',
  'planForNextDay',
  'plan_for_next_day',
  'nextDaysPlan',
  'next_days_plan',
  'nextDayActivity',
  'next_day_activity',
  'nextDayTasks',
  'next_day_tasks',
  'nextDayTarget',
  'next_day_target',
  'nextDayRows',
  'next_day_rows',
  'tomorrowWork',
  'tomorrow_work',
  'tomorrowTasks',
  'tomorrow_tasks',
  'tomorrowTarget',
  'tomorrow_target',
  'tomorrowPlanRows',
  'tomorrow_plan_rows',
  'workTomorrow',
  'work_tomorrow',
  'followingDayPlan',
  'following_day_plan',
  'dayAfterPlan',
  'futurePlan',
  'future_plan',
  'upcomingPlan',
  'upcoming_plan',
  'upcomingWork',
  'upcoming_work',
  'nextPlan',
  'next_plan',
];

const NEXT_DAY_KEY_PATTERN =
  /next[\s_-]?day|tomorrow|tomorrows|following[\s_-]?day|upcoming[\s_-]?(?:plan|work)|plan[\s_-]?for[\s_-]?next|plan[\s_-]?for[\s_-]?tomorrow|bholi|day[\s_-]?after/i;
const NEXT_DAY_KEY_IGNORE =
  /photo|image|attachment|file|url|avatar|token|secret|cookie|password|signature|base64|date$|time$|_at$|At$|Id$|_id$/i;
const NEXT_DAY_PROSE_PATTERN =
  /\b(tomorrow|tomorrow['’]s|next\s+day|following\s+day|bholi)\b/i;

function extractNextDayPlanItems(
  obj: Record<string, unknown>,
  maxItems = 12,
  maxItemLen = 220,
  proseSources?: Array<{ label: string; text: string }>
): { items: string[]; matchedKeys: string[] } {
  const seen = new Set<string>();
  const items: string[] = [];
  const matchedKeys: string[] = [];

  const pushValues = (source: unknown, keyLabel: string) => {
    const extracted = extractFlexibleLineItems(source, maxItems, maxItemLen);
    if (extracted.length === 0) return;
    let added = false;
    for (const line of extracted) {
      const norm = line.toLowerCase().replace(/\s+/g, ' ').trim();
      if (!norm || seen.has(norm)) continue;
      seen.add(norm);
      items.push(line);
      added = true;
      if (items.length >= maxItems) break;
    }
    if (added && !matchedKeys.includes(keyLabel)) {
      matchedKeys.push(keyLabel);
    }
  };

  for (const key of NEXT_DAY_EXPLICIT_KEYS) {
    if (key in obj && obj[key] != null && obj[key] !== '' && obj[key] !== false) {
      pushValues(obj[key], key);
      if (items.length >= maxItems) break;
    }
  }

  // Scan nested plan/schedule/tomorrow/report/details containers (1 level deep)
  const nestedContainers = [
    'plan', 'plans', 'workPlan', 'work_plan', 'schedule', 'nextDay', 'next_day', 'tomorrow',
    'report', 'data', 'details', 'sections', 'summary', 'form', 'dailyReport', 'daily_report',
    'entries', 'meta',
  ];
  for (const containerKey of nestedContainers) {
    if (items.length >= maxItems) break;
    const nested = asRecord(obj[containerKey]);
    if (Object.keys(nested).length === 0) continue;
    const isTomorrowContainer =
      containerKey === 'nextDay' || containerKey === 'next_day' || containerKey === 'tomorrow';
    for (const [nk, nv] of Object.entries(nested)) {
      if (nv == null || nv === '' || nv === false || typeof nv === 'boolean' || NEXT_DAY_KEY_IGNORE.test(nk)) {
        continue;
      }
      if (isTomorrowContainer || NEXT_DAY_KEY_PATTERN.test(nk)) {
        pushValues(nv, `${containerKey}.${nk}`);
        if (items.length >= maxItems) break;
      }
    }
  }

  // Auto-detect any custom/unknown top-level key matching next-day/tomorrow pattern
  if (items.length < maxItems) {
    for (const [k, v] of Object.entries(obj)) {
      if (v == null || v === '' || v === false || typeof v === 'boolean') continue;
      if (NEXT_DAY_EXPLICIT_KEYS.includes(k)) continue;
      if (NEXT_DAY_KEY_IGNORE.test(k)) continue;
      if (NEXT_DAY_KEY_PATTERN.test(k)) {
        pushValues(v, k);
        if (items.length >= maxItems) break;
      }
    }
  }

  // Scan section arrays (e.g., [{ title: "Work plan for tomorrow", items: [...] }])
  if (items.length < maxItems) {
    const sectionItems = extractSectionArrayItems(
      obj,
      /work\s*plan\s*for\s*tomorrow|tomorrow|next\s*day|bholi/i,
      maxItems - items.length,
      maxItemLen
    );
    if (sectionItems.length > 0) {
      pushValues(sectionItems, 'sections:tomorrow');
    }
  }

  // Scan numbered text blocks inside formatted report text / message / body fields
  if (items.length < maxItems) {
    const textCandidates = [
      { key: 'text', val: obj.text },
      { key: 'rawText', val: obj.rawText },
      { key: 'message', val: obj.message },
      { key: 'body', val: obj.body },
      { key: 'content', val: obj.content },
      { key: 'formattedText', val: obj.formattedText },
      { key: 'reportText', val: obj.reportText },
      { key: 'siteUpdate', val: obj.siteUpdate },
    ];
    for (const cand of textCandidates) {
      if (typeof cand.val !== 'string' || !cand.val.trim()) continue;
      const secLines = extractNumberedReportSectionLines(
        cand.val,
        /work\s*plan\s*for\s*tomorrow|tomorrow|next\s*day|bholi/i,
        maxItems - items.length,
        maxItemLen
      );
      if (secLines.length > 0) {
        pushValues(secLines, `sectionText:${cand.key}`);
        if (items.length >= maxItems) break;
      }
    }
  }

  // Prose extraction fallback: catch "tomorrow" / "next day" / "bholi" clauses hidden inside
  // remarks, notes, decisions, work items, problems, or unmapped raw fallback fields
  if (proseSources && items.length < maxItems) {
    for (const src of proseSources) {
      if (!src.text || !NEXT_DAY_PROSE_PATTERN.test(src.text)) continue;
      const sentences = src.text
        .split(/(?<=[.!?])\s+|\r?\n|;+|\s*\|\s*/)
        .map((s) => s.trim())
        .filter((s) => s.length >= 6 && NEXT_DAY_PROSE_PATTERN.test(s));
      for (const sentence of sentences) {
        const cleaned = sentence.replace(/^[a-zA-Z_][\w.-]*:\s*/, '').trim();
        if (!cleaned || cleaned.length < 6) continue;
        pushValues(cleaned, `prose:${src.label}`);
        if (items.length >= maxItems) break;
      }
      if (items.length >= maxItems) break;
    }
  }

  return { items, matchedKeys };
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

function stripUrlsAndSecrets(raw: string): string {
  return raw
    .replace(/https?:\/\/\S+/gi, '')
    .replace(/AIza[0-9A-Za-z_-]{16,}/g, '[redacted]')
    .replace(/\s+/g, ' ')
    .trim();
}

function parseIncludedObligations(raw: unknown): string[] {
  const out: string[] = [];
  const seen = new Set<string>();
  const push = (value: unknown) => {
    const clean = stripUrlsAndSecrets(asStr(value, 100));
    if (!clean) return;
    const key = clean.toLowerCase();
    if (seen.has(key)) return;
    seen.add(key);
    out.push(clean);
  };

  if (typeof raw === 'string') {
    for (const part of raw.split(/[\n;,]+/)) {
      push(part);
      if (out.length >= 20) break;
    }
    return out;
  }

  for (const item of asArray(raw)) {
    if (typeof item === 'string') {
      push(item);
    } else {
      const rec = asRecord(item);
      push(rec.name ?? rec.title ?? rec.label ?? rec.obligation);
    }
    if (out.length >= 20) break;
  }
  return out;
}

function normalizePhaseStatus(raw: unknown, obj: Record<string, unknown>): string {
  const str = asStr(raw, 40).trim();
  if (str) return str;
  if (obj.completed === true || obj.done === true || obj.isDone === true) return 'Completed';
  if (obj.inProgress === true || obj.active === true) return 'In Progress';
  const progressVal = asNum(obj.progress ?? obj.percent ?? obj.percentage, NaN);
  if (Number.isFinite(progressVal)) {
    if (progressVal >= 100) return 'Completed';
    if (progressVal > 0) return 'In Progress';
  }
  return 'Pending';
}

function parseProjectPhases(raw: unknown): ErpProjectPhase[] {
  const out: ErpProjectPhase[] = [];
  const seen = new Set<string>();

  const list = Array.isArray(raw) ? raw : extractArrayFromMaybeMap(raw);
  for (const item of list) {
    if (out.length >= 30) break;
    if (typeof item === 'string') {
      const name = stripUrlsAndSecrets(item).slice(0, 100);
      if (!name || seen.has(name.toLowerCase())) continue;
      seen.add(name.toLowerCase());
      out.push({ name, status: 'Active' });
      continue;
    }
    const obj = asRecord(item);
    const name = stripUrlsAndSecrets(
      asStr(obj.name ?? obj.title ?? obj.label ?? obj.phase ?? obj.stage, 100)
    );
    if (!name || seen.has(name.toLowerCase())) continue;
    seen.add(name.toLowerCase());

    const status = normalizePhaseStatus(obj.status ?? obj.state, obj);
    const rawProgress = asNum(obj.progress ?? obj.percent ?? obj.percentage, NaN);
    const progress =
      Number.isFinite(rawProgress) && rawProgress >= 0
        ? Math.min(100, Math.round(rawProgress))
        : undefined;
    const startDate = extractDateISO(obj.startDate ?? obj.start_date);
    const targetDate = extractDateISO(obj.targetDate ?? obj.target_date ?? obj.dueDate ?? obj.due_date);
    const completedDate = extractDateISO(obj.completedDate ?? obj.completed_date ?? obj.endDate ?? obj.end_date);

    out.push({
      name,
      status,
      ...(progress !== undefined ? { progress } : {}),
      ...(startDate ? { startDate } : {}),
      ...(targetDate ? { targetDate } : {}),
      ...(completedDate ? { completedDate } : {}),
    });
  }
  return out;
}

function parseWorkspaceDocuments(
  rawDocs: unknown,
  resolveProjectName: (projectId: unknown, fallbackName?: unknown) => string
): ErpDigestDocument[] {
  const list = Array.isArray(rawDocs) ? rawDocs : extractArrayFromMaybeMap(rawDocs);
  const out: ErpDigestDocument[] = [];
  for (const doc of list) {
    const obj = asRecord(doc);
    if (obj.deleted === true) continue;
    const name = stripUrlsAndSecrets(asStr(obj.name ?? obj.title, 120));
    if (!name) continue;
    const uploadedAt =
      extractDateISO(obj.uploadedAt ?? obj.uploaded_at ?? obj.createdAt ?? obj.created_at) ||
      asStr(obj.uploadedAt ?? obj.createdAt, 32);
    const versionRaw = obj.version;
    const version =
      typeof versionRaw === 'number' && Number.isFinite(versionRaw)
        ? `v${versionRaw}`
        : stripUrlsAndSecrets(asStr(versionRaw, 20));
    out.push({
      id: asStr(obj.id, 64),
      project: resolveProjectName(obj.projectId ?? obj.project_id, obj.project ?? obj.projectName),
      name,
      category: stripUrlsAndSecrets(asStr(obj.category, 50)),
      kind: stripUrlsAndSecrets(asStr(obj.kind, 40)),
      status: stripUrlsAndSecrets(asStr(obj.status, 40)),
      version,
      note: stripUrlsAndSecrets(asStr(obj.note, 160)),
      uploadedAt,
      createdByName: stripUrlsAndSecrets(asStr(obj.createdByName ?? obj.created_by_name, 80)),
    });
  }
  out.sort((a, b) => (b.uploadedAt || '').localeCompare(a.uploadedAt || ''));
  return out.slice(0, 150);
}

function isIssueOrCompletionRecord(obj: Record<string, unknown>): boolean {
  const descriptor = [
    asStr(obj.kind, 40),
    asStr(obj.type, 40),
    asStr(obj.recordType ?? obj.record_type, 40),
    asStr(obj.category, 40),
  ]
    .join(' ')
    .toLowerCase()
    .replace(/[_-]+/g, ' ')
    .trim();
  if (!descriptor) return false;
  // Explicitly skip material requests/transfers/POs so they don't get misclassified
  if (/\b(requisition|material|transfer|purchase|stock|indent|receipt|consumption|po|invoice|bill)\b/.test(descriptor)) {
    return false;
  }
  return /\b(issue|defect|snag|completion|handover|punch|ncr|inspection|complaint|rectification)\b/.test(
    descriptor
  );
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

  // 1. Projects (retain all active sites — handles 14–15+ up to 40)
  const state = asRecord(raw.state);
  const workspace = asRecord(state.workspace);
  const rawProjects = extractArrayFromMaybeMap(
    workspace.projects ?? state.projects ?? workspace.sites ?? state.sites
  );
  const projectNameById = new Map<string, string>();
  const projectByNormKey = new Map<string, ErpDigestProject>();
  const projectEngineerByName = new Map<string, string>();
  const activeProjects: ErpDigestProject[] = [];

  for (const p of rawProjects) {
    const obj = asRecord(p);
    const id = asStr(obj.id ?? obj.projectId ?? obj.project_id ?? obj.siteId ?? obj.site_id, 64);
    const code = asStr(obj.code ?? obj.projectCode ?? obj.project_code, 30);
    const name = asStr(obj.name || obj.title || obj.projectName || obj.siteName || code, 100);
    if (id && name) projectNameById.set(id, name);
    if (code && name) projectNameById.set(code, name);

    const status = asStr(obj.status, 40) || 'Active';
    if (isClosedProjectStatus(status)) continue;

    const resolvedName = name || id || 'Unnamed Project';
    const engineer = asStr(obj.engineer || obj.engineerName || obj.engineer_name, 60);
    if (engineer) projectEngineerByName.set(normalizeProjectKey(resolvedName), engineer);

    const constructionMonthsRaw = asNum(
      obj.constructionMonths ?? obj.construction_months,
      NaN
    );
    const constructionMonths =
      Number.isFinite(constructionMonthsRaw) && constructionMonthsRaw > 0
        ? Math.min(240, Math.round(constructionMonthsRaw))
        : undefined;
    const includedObligations = parseIncludedObligations(
      obj.includedObligations ?? obj.included_obligations
    );
    const phases = parseProjectPhases(obj.phases);
    const clientVal = asStr(obj.client ?? obj.clientName ?? obj.client_name, 100);
    const descriptionVal = asStr(obj.description, 220);
    const projectTypeVal = asStr(obj.projectType ?? obj.project_type, 60);
    const signedDateVal = extractDateISO(obj.signedDate ?? obj.signed_date);
    const startDateVal = extractDateISO(obj.startDate ?? obj.start_date);

    const proj: ErpDigestProject = {
      id,
      code,
      name: resolvedName,
      location: asStr(obj.location || obj.address || obj.area || obj.zone, 80),
      engineer,
      manager: asStr(obj.manager || obj.managerName || obj.manager_name, 60),
      status,
      targetDate: extractDateISO(obj.targetDate ?? obj.target_date),
      ...(clientVal ? { client: clientVal } : {}),
      ...(descriptionVal ? { description: descriptionVal } : {}),
      ...(projectTypeVal ? { projectType: projectTypeVal } : {}),
      ...(constructionMonths !== undefined ? { constructionMonths } : {}),
      ...(signedDateVal ? { signedDate: signedDateVal } : {}),
      ...(startDateVal ? { startDate: startDateVal } : {}),
      ...(includedObligations.length > 0 ? { includedObligations } : {}),
      ...(phases.length > 0 ? { phases } : {}),
    };
    activeProjects.push(proj);

    if (id) projectByNormKey.set(normalizeProjectKey(id), proj);
    if (code) projectByNormKey.set(normalizeProjectKey(code), proj);
    projectByNormKey.set(normalizeProjectKey(resolvedName), proj);
  }

  const resolveActiveProject = (obj: Record<string, unknown>): ErpDigestProject | null => {
    const nestedProj = asRecord(obj.project);
    const keys = [
      asStr(obj.projectId ?? obj.project_id ?? obj.siteId ?? obj.site_id ?? nestedProj.id, 64),
      asStr(obj.projectCode ?? obj.project_code ?? obj.code ?? nestedProj.code, 40),
      asStr(
        (typeof obj.project === 'string' ? obj.project : '') ||
          obj.projectName ||
          obj.project_name ||
          obj.siteName ||
          obj.site_name ||
          (typeof obj.site === 'string' ? obj.site : '') ||
          nestedProj.name,
        100
      ),
    ].filter(Boolean);

    for (const k of keys) {
      const hit = projectByNormKey.get(normalizeProjectKey(k));
      if (hit) return hit;
    }

    // Unique normalized substring fallback (e.g., "Kaushaltar" inside "Kaushaltar Residence")
    for (const k of keys) {
      const normK = normalizeProjectKey(k).replace(/[^a-z0-9]+/g, ' ').trim();
      if (normK.length < 4) continue;
      const matches = activeProjects.filter((p) => {
        const normP = normalizeProjectKey(p.name).replace(/[^a-z0-9]+/g, ' ').trim();
        return normP.length >= 4 && (normP.includes(normK) || normK.includes(normP));
      });
      if (matches.length === 1) return matches[0];
    }
    return null;
  };

  const resolveProjectName = (projectId: unknown, fallbackName?: unknown): string => {
    const fb = asStr(fallbackName, 100);
    if (fb) return fb;
    const pid = asStr(projectId, 64);
    if (!pid) return '';
    return projectNameById.get(pid) || pid;
  };

  // 2. Daily Reports — auto-detect container, accept Draft/Submitted/Approved, parse diverse dates & keys
  const detected = extractReportCandidates(
    state,
    workspace,
    raw.fallbackReports,
    raw.fallbackReportEndpoint
  );
  const rawReports = detected.items;
  let todayReportsCount = 0;
  let reportsWithDate = 0;
  let bsDatesSkipped = 0;
  let unmatchedReportCount = 0;
  let latestReportDateSeen: string | null = null;
  const unmatchedLabelsSet = new Set<string>();
  const statusCounts: Record<string, number> = {};
  const sampleReportKeysSet = new Set<string>();
  const detectedNextDayKeysSet = new Set<string>();
  const candidateReports: Array<{ sortKey: string; report: ErpDigestReport }> = [];
  const todayReportedKeys = new Set<string>();
  const lastReportDateByKey = new Map<string, string>();
  const reportHistoryByKey = new Map<string, ErpSiteReportEntry[]>();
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
    if (Object.keys(obj).length === 0) continue;
    if (sampleReportKeysSet.size < 35) {
      for (const k of Object.keys(obj)) {
        if (sampleReportKeysSet.size >= 35) break;
        sampleReportKeysSet.add(k);
      }
    }
    if (isDeletedReport(obj)) continue;

    const status = asStr(obj.status || obj.approvalStatus || obj.reportStatus, 40);
    const statusBucket = normalizeStatusBucket(status);
    statusCounts[statusBucket] = (statusCounts[statusBucket] ?? 0) + 1;

    if (
      isLikelyBikramSambatDate(obj.date) ||
      isLikelyBikramSambatDate(obj.reportDate) ||
      isLikelyBikramSambatDate(obj.bsDate)
    ) {
      bsDatesSkipped++;
    }

    const maxAdYear = Math.max(2049, Number(snapshotDate.slice(0, 4)) + 2);
    const dateStr =
      extractDateISO(obj.adDate, { maxAdYear }) ||
      extractDateISO(obj.dateAd, { maxAdYear }) ||
      extractDateISO(obj.date_ad, { maxAdYear }) ||
      extractDateISO(obj.englishDate, { maxAdYear }) ||
      extractDateISO(obj.english_date, { maxAdYear }) ||
      extractDateISO(obj.gregorianDate, { maxAdYear }) ||
      extractDateISO(obj.date, { maxAdYear }) ||
      extractDateISO(obj.reportDate, { maxAdYear }) ||
      extractDateISO(obj.report_date, { maxAdYear }) ||
      extractDateISO(obj.dsrDate, { maxAdYear }) ||
      extractDateISO(obj.dsr_date, { maxAdYear }) ||
      extractDateISO(obj.entryDate, { maxAdYear }) ||
      extractDateISO(obj.entry_date, { maxAdYear }) ||
      extractDateISO(obj.submittedAt, { maxAdYear }) ||
      extractDateISO(obj.submitted_at, { maxAdYear }) ||
      extractDateISO(obj.approvedAtPrecise, { maxAdYear }) ||
      extractDateISO(obj.approved_at, { maxAdYear }) ||
      extractDateISO(obj.createdAt, { maxAdYear }) ||
      extractDateISO(obj.created_at, { maxAdYear }) ||
      extractDateISO(obj.updatedAt, { maxAdYear }) ||
      extractDateISO(obj.updated_at, { maxAdYear });

    if (dateStr) {
      reportsWithDate++;
      if (!latestReportDateSeen || dateStr > latestReportDateSeen) {
        latestReportDateSeen = dateStr;
      }
    }

    const matchedProject = resolveActiveProject(obj);
    const rawProjectId = asStr(
      obj.projectId ?? obj.project_id ?? obj.siteId ?? obj.site_id,
      64
    );
    const nestedProj = asRecord(obj.project);
    const fallbackRawLabel = asStr(
      (typeof obj.project === 'string' ? obj.project : '') ||
        obj.projectName ||
        obj.project_name ||
        obj.siteName ||
        obj.site_name ||
        (typeof obj.site === 'string' ? obj.site : '') ||
        nestedProj.name ||
        obj.projectCode ||
        obj.project_code ||
        rawProjectId,
      100
    );
    const projectName = matchedProject?.name || resolveProjectName(rawProjectId, fallbackRawLabel);
    const projectNorm = normalizeProjectKey(projectName);

    if (!matchedProject) {
      unmatchedReportCount++;
      if (fallbackRawLabel && unmatchedLabelsSet.size < 12) {
        unmatchedLabelsSet.add(fallbackRawLabel.slice(0, 60));
      }
    }

    const workItems = extractFlexibleLineItems(
      firstNonEmptyValue(
        obj.workItems,
        obj.work_items,
        obj.workCompletedYesterday,
        obj.work_completed_yesterday,
        obj.workCompleted,
        obj.work_completed,
        obj.completedWork,
        obj.completed_work,
        obj.works,
        obj.workDone,
        obj.work_done,
        obj.activities,
        obj.tasks
      ),
      12,
      220
    );
    const workPlanToday = extractFlexibleLineItems(
      firstNonEmptyValue(
        obj.workPlanToday,
        obj.work_plan_today,
        obj.todayPlan,
        obj.today_plan,
        obj.planToday,
        obj.plan_today,
        obj.todaysPlan,
        obj.plannedToday,
        obj.planForToday,
        obj.workPlanForToday
      ),
      12,
      220
    );
    const materialStock = extractFlexibleLineItems(
      firstNonEmptyValue(
        obj.materialStock,
        obj.material_stock,
        obj.stockRows,
        obj.stock_rows,
        obj.stockItems,
        obj.siteStock,
        obj.currentStock,
        obj.materialsStock,
        obj.stock
      ),
      18,
      110
    );
    const receivedSrc = firstNonEmptyValue(
      obj.receivedRows,
      obj.received_rows,
      obj.materialsReceived,
      obj.materials_received,
      obj.receivedYesterday,
      obj.materials_received_yesterday
    );
    const receivedItems = extractFlexibleLineItems(receivedSrc, 12, 110);
    const receivedSummary = summarizeReportRows(receivedSrc, 6, 220);
    const consumedSrc = firstNonEmptyValue(
      obj.consumedRows,
      obj.consumed_rows,
      obj.materialsConsumed,
      obj.materials_consumed,
      obj.usedRows
    );
    const consumedItems = extractFlexibleLineItems(consumedSrc, 12, 110);
    const consumedSummary = summarizeReportRows(consumedSrc, 6, 220);
    const reqSource = firstNonEmptyValue(obj.requirementRows, obj.requirement_rows, obj.requirements);
    const requirementItems = extractFlexibleLineItems(reqSource, 10, 110);
    const reqCount = Array.isArray(reqSource) ? reqSource.length : requirementItems.length;
    const problems = combineDistinctText(320, obj.problems, obj.issues, obj.challenges, obj.blockers);
    const decisions = combineDistinctText(420, obj.decisions, obj.remarks, obj.notes);
    const { manpowerNote, manpower } = extractManpowerBreakdown(obj);
    const reviewNote = asStr(obj.reviewNote ?? obj.review_note ?? obj.pmNote, 220);
    const weather = asStr(obj.weather, 40);
    const rawFallbackText = extractRawFallbackText(obj, 1200);
    const nextDayExtracted = extractNextDayPlanItems(obj, 12, 220, [
      { label: 'remarks', text: combineDistinctText(600, obj.remarks, obj.notes, obj.decisions) },
      { label: 'workPlanToday', text: workPlanToday.join('; ') },
      { label: 'workCompleted', text: workItems.join('; ') },
      { label: 'problems', text: problems },
      { label: 'raw', text: rawFallbackText },
    ]);
    const workPlanTomorrow = nextDayExtracted.items;
    for (const k of nextDayExtracted.matchedKeys) {
      if (detectedNextDayKeysSet.size < 16) detectedNextDayKeysSet.add(k);
    }

    if (dateStr) {
      if (rawProjectId) recordProjectDate(rawProjectId, dateStr);
      if (matchedProject?.id) recordProjectDate(matchedProject.id, dateStr);
      if (matchedProject?.name) recordProjectDate(matchedProject.name, dateStr);
      if (projectName) recordProjectDate(projectName, dateStr);

      if (dateStr === snapshotDate) {
        todayReportsCount++;
        if (rawProjectId) todayReportedKeys.add(normalizeProjectKey(rawProjectId));
        if (matchedProject?.id) todayReportedKeys.add(normalizeProjectKey(matchedProject.id));
        if (matchedProject?.name) todayReportedKeys.add(normalizeProjectKey(matchedProject.name));
        if (projectName) todayReportedKeys.add(projectNorm);
      }

      const fullEntry: ErpSiteReportEntry = {
        id: asStr(obj.id, 64),
        date: dateStr,
        daysSinceSnapshot: diffDaysISO(dateStr, snapshotDate),
        status: status || 'Unspecified',
        weather,
        manpowerNote,
        ...(manpower ? { manpower } : {}),
        workCompleted: workItems,
        workPlanToday,
        workPlanTomorrow,
        materialStock,
        receivedItems,
        consumedItems,
        requirementItems,
        receivedSummary: receivedSummary.slice(0, 400),
        consumedSummary: consumedSummary.slice(0, 400),
        problems,
        decisions,
        reviewNote,
        ...(rawFallbackText ? { rawFallbackText } : {}),
      };
      const pushHistory = (key: string) => {
        if (!key) return;
        const norm = normalizeProjectKey(key);
        const arr = reportHistoryByKey.get(norm) ?? [];
        // Replace same-date entry if richer, else append
        const sameIdx = arr.findIndex((x) => x.date === fullEntry.date);
        if (sameIdx >= 0) {
          if (scoreReportRichness(fullEntry) > scoreReportRichness(arr[sameIdx])) {
            arr[sameIdx] = fullEntry;
          }
        } else {
          arr.push(fullEntry);
        }
        arr.sort((a, b) => b.date.localeCompare(a.date));
        reportHistoryByKey.set(norm, arr.slice(0, 3));
      };
      if (rawProjectId) pushHistory(rawProjectId);
      if (matchedProject?.id) pushHistory(matchedProject.id);
      if (matchedProject?.name) pushHistory(matchedProject.name);
      if (projectName) pushHistory(projectName);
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
            asStr(obj.engineer || obj.engineerName || obj.engineer_name, 60) ||
            matchedProject?.engineer ||
            projectEngineerByName.get(projectNorm) ||
            '',
          days: [],
        };
        trendBuckets.set(bucketKey, bucket);
      }
      bucket.days.push({
        date: dateStr,
        status: status || 'Unspecified',
        workSummary: workItems.slice(0, 6).join('; ').slice(0, 320),
        problems: problems.slice(0, 320),
        manpowerNote: manpowerNote.slice(0, 160),
        requirements: requirementItems.slice(0, 8),
      });
    }

    const hasProblems = hasNonEmptyContent(obj.problems ?? obj.issues);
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
        weather,
        status: status || 'Unspecified',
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

  // Deterministic missing-today-report detection & actual latest report per active project (ALL 14-15+ sites)
  const missingTodayReports: ErpDigestMissingReport[] = [];
  const lastSiteReports: ErpDigestLastSiteReport[] = [];
  const siteReportHistories: Record<string, ErpSiteReportEntry[]> = {};
  for (const p of activeProjects) {
    const idKey = p.id ? normalizeProjectKey(p.id) : '';
    const codeKey = p.code ? normalizeProjectKey(p.code) : '';
    const nameKey = normalizeProjectKey(p.name);

    const isTodayReported =
      (idKey && todayReportedKeys.has(idKey)) ||
      (codeKey && todayReportedKeys.has(codeKey)) ||
      todayReportedKeys.has(nameKey);

    // Merge up to last 3 unique-date full DSRs across id/code/name keys
    const mergedByDate = new Map<string, ErpSiteReportEntry>();
    for (const k of [idKey, codeKey, nameKey]) {
      if (!k) continue;
      for (const entry of reportHistoryByKey.get(k) ?? []) {
        const prev = mergedByDate.get(entry.date);
        if (!prev || scoreReportRichness(entry) > scoreReportRichness(prev)) {
          mergedByDate.set(entry.date, entry);
        }
      }
    }
    const historyList = Array.from(mergedByDate.values())
      .sort((a, b) => b.date.localeCompare(a.date))
      .slice(0, 3);
    siteReportHistories[p.name] = historyList;

    const chosenLatest = historyList[0];

    if (chosenLatest) {
      lastSiteReports.push({
        project: p.name,
        code: p.code,
        ...(p.location ? { location: p.location } : {}),
        engineer: p.engineer,
        lastReportDate: chosenLatest.date,
        daysSinceLastReport: diffDaysISO(chosenLatest.date, snapshotDate),
        isTodayMissing: !isTodayReported,
        status: chosenLatest.status,
        weather: chosenLatest.weather,
        manpowerNote: chosenLatest.manpowerNote,
        ...(chosenLatest.manpower ? { manpower: chosenLatest.manpower } : {}),
        workItems: chosenLatest.workCompleted,
        ...(chosenLatest.workPlanToday.length > 0 ? { workPlanToday: chosenLatest.workPlanToday } : {}),
        ...(chosenLatest.workPlanTomorrow.length > 0 ? { workPlanTomorrow: chosenLatest.workPlanTomorrow } : {}),
        ...(chosenLatest.materialStock.length > 0 ? { materialStock: chosenLatest.materialStock } : {}),
        ...(chosenLatest.receivedItems.length > 0 ? { receivedItems: chosenLatest.receivedItems } : {}),
        ...(chosenLatest.consumedItems.length > 0 ? { consumedItems: chosenLatest.consumedItems } : {}),
        receivedSummary: chosenLatest.receivedSummary,
        consumedSummary: chosenLatest.consumedSummary,
        requirementItems: chosenLatest.requirementItems,
        problems: chosenLatest.problems,
        decisions: chosenLatest.decisions,
        reviewNote: chosenLatest.reviewNote,
        ...(chosenLatest.rawFallbackText ? { rawFallbackText: chosenLatest.rawFallbackText } : {}),
      });
    }

    if (isTodayReported) {
      continue;
    }

    const lastDateCandidates = [
      idKey ? lastReportDateByKey.get(idKey) : undefined,
      codeKey ? lastReportDateByKey.get(codeKey) : undefined,
      lastReportDateByKey.get(nameKey),
    ].filter((d): d is string => Boolean(d));
    const lastReportDate = lastDateCandidates.sort((a, b) => b.localeCompare(a))[0] ?? null;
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

  const reportDiagnostics: ErpReportDiagnostics = {
    parserVersion: ERP_PARSER_VERSION,
    reportSource: detected.source,
    stateTopLevelKeys: Object.keys(state).slice(0, 25),
    totalRawReports: rawReports.length,
    reportsWithDate,
    reportsMatchedToday: todayReportsCount,
    unmatchedReportCount,
    unmatchedProjectLabels: Array.from(unmatchedLabelsSet),
    statusCounts,
    sampleReportKeys: Array.from(sampleReportKeysSet),
    ...(detectedNextDayKeysSet.size > 0
      ? { detectedNextDayPlanKeys: Array.from(detectedNextDayKeysSet) }
      : {}),
    ...(bsDatesSkipped > 0 ? { bsDatesConvertedOrSkipped: bsDatesSkipped } : {}),
    ...(raw.fallbackReportEndpoint ? { fallbackEndpointUsed: raw.fallbackReportEndpoint } : {}),
    latestReportDateSeen,
  };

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

  // 3b. Conservative read-only Issues & Completion subset from state.records
  const issueCompletionCandidates: ErpIssueCompletionRecord[] = [];
  for (const rec of rawRecords) {
    const obj = asRecord(rec);
    if (obj.deleted === true) continue;
    if (!isIssueOrCompletionRecord(obj)) continue;
    const rawDate =
      extractDateISO(obj.date) ||
      extractDateISO(obj.submittedAt) ||
      extractDateISO(obj.createdAt);
    const kindLabel =
      asStr(obj.kind ?? obj.type ?? obj.recordType ?? obj.record_type ?? obj.category, 50) ||
      'Issue / Completion';
    const summaryText = stripUrlsAndSecrets(
      asStr(
        obj.title ??
          obj.summary ??
          obj.approvalReason ??
          obj.description ??
          obj.note ??
          obj.reference,
        180
      )
    );
    issueCompletionCandidates.push({
      id: asStr(obj.id, 64),
      reference: asStr(obj.reference, 60),
      kind: kindLabel,
      project: resolveProjectName(obj.projectId, obj.project || obj.projectName),
      status: asStr(obj.status, 50) || 'Open',
      date: rawDate,
      summary: summaryText,
      reportedBy: asStr(obj.requestedBy ?? obj.createdByName ?? obj.createdBy, 80),
    });
  }
  issueCompletionCandidates.sort((a, b) => (b.date || '').localeCompare(a.date || ''));
  const issueCompletionRecords = issueCompletionCandidates.slice(0, 40);

  // 3c. Workspace documents (strictly metadata only; no URLs/blobs)
  const documents = parseWorkspaceDocuments(
    workspace.documents ?? state.documents,
    resolveProjectName
  );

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
      documentsCount: documents.length,
      issueCompletionCount: issueCompletionCandidates.length,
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
      .slice(0, 40),
    siteReportHistories,
    missingTodayReports: missingTodayReports.slice(0, 40),
    sevenDayTrends,
    reportDiagnostics,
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
    ...(documents.length > 0 ? { documents } : {}),
    ...(issueCompletionRecords.length > 0 ? { issueCompletionRecords } : {}),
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

  let fallbackReports: unknown[] | null = null;
  let fallbackReportEndpoint: string | undefined;
  const stateObj = asRecord(stateRes.data);
  const wsObj = asRecord(stateObj.workspace);
  const initialDetected = extractReportCandidates(stateObj, wsObj);
  if (initialDetected.items.length === 0) {
    // Strictly read-only fallback probes when /api/state contains no daily reports
    const [dailyReportsRes, reportsRes] = await Promise.all([
      fetchJsonWithTimeout<unknown>(
        `${config.baseUrl}/api/daily-reports`,
        { method: 'GET', headers: readHeaders },
        5_000
      ),
      fetchJsonWithTimeout<unknown>(
        `${config.baseUrl}/api/reports`,
        { method: 'GET', headers: readHeaders },
        5_000
      ),
    ]);
    const unwrapList = (payload: unknown): unknown[] => {
      if (Array.isArray(payload)) return payload;
      const rec = asRecord(payload);
      return extractArrayFromMaybeMap(rec.data ?? rec.reports ?? rec.rows ?? rec.items);
    };
    const dailyList = dailyReportsRes.ok ? unwrapList(dailyReportsRes.data) : [];
    const repList = reportsRes.ok ? unwrapList(reportsRes.data) : [];
    if (dailyList.length > 0) {
      fallbackReports = dailyList;
      fallbackReportEndpoint = '/api/daily-reports';
    } else if (repList.length > 0) {
      fallbackReports = repList;
      fallbackReportEndpoint = '/api/reports';
    }
  }

  return {
    state: stateRes.data,
    stockAll: stockAllRes.ok ? stockAllRes.data : null,
    notifications: notificationsRes.ok ? notificationsRes.data : null,
    weeklyReports: weeklyReportsRes.ok ? weeklyReportsRes.data : null,
    verification: verificationRes.ok ? verificationRes.data : null,
    leave: leaveRes.ok ? leaveRes.data : null,
    managerAttendance: attendanceRes.ok ? attendanceRes.data : null,
    ...(fallbackReports ? { fallbackReports, fallbackReportEndpoint } : {}),
    warnings,
  };
}
