import {
  AlertTriangle,
  ArrowLeftRight,
  Bell,
  Briefcase,
  CalendarClock,
  Check,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  ClipboardCheck,
  ClipboardCopy,
  Clock,
  Database,
  FileText,
  FileWarning,
  Loader2,
  Lock,
  MapPin,
  MessageSquare,
  Package,
  PackageX,
  Plus,
  RefreshCw,
  RotateCcw,
  ShieldCheck,
  Square,
  StickyNote,
  Timer,
  Trash2,
  TrendingDown,
  Users,
} from 'lucide-react';
import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { supabase } from '../lib/supabase';
import { buildTomorrowEngineerPlan } from '../lib/dispatch-planner';
import { addDaysISO } from '../lib/domain-utils';
import type { AiChatAction } from '../lib/ai-actions';
import type { Site } from '../types/database';
import type {
  ErpAppointmentPin,
  ErpCompactDigest,
  ErpCrossCheckFinding,
  ErpDigestLastSiteReport,
  ErpDigestLeave,
  ErpDigestLowStockItem,
  ErpDigestMissingReport,
  ErpDigestNotification,
  ErpDigestProjectTrend,
  ErpDigestRecord,
  ErpDigestReport,
  ErpDigestVerification,
  ErpDigestWeeklyReport,
  ErpDispatchPriority,
  ErpEngineerDirective,
  ErpEngineerDispatch,
  ErpPmBriefing,
  ErpProcurementList,
  ErpRedFlag,
  ErpRedFlagSeverity,
  ErpReportDiagnostics,
  ErpSimonBrief,
  ErpSiteAnalysis,
  ErpSitePlan,
  ErpSiteReportEntry,
  ErpSiteSuggestedAction,
} from '../lib/jadan-erp';
import { ERP_PARSER_VERSION } from '../lib/jadan-erp';
import { getErpDocumentsForSite, matchErpProjectForSite } from '../lib/erp-rag';
import type { ErpActionItem, ErpActionPriority, ErpSnapshotRow } from '../lib/erp-server';

interface ErpInsightsTabProps {
  useSupabase: boolean;
  sites?: Site[];
  logDate?: string;
  onApplyActions?: (
    actions: AiChatAction[],
    options?: { targetDate?: string }
  ) => Promise<void> | void;
  onSnapshotDigest?: (digest: ErpCompactDigest | null) => void;
}

const CLIENT_SYNC_TIMEOUT_MS = 58_000;
const CLIENT_SITE_TIMEOUT_MS = 45_000;
const CLIENT_LOAD_TIMEOUT_MS = 12_000;
const SITE_QUEUE_CONCURRENCY = 2;

type SiteQueueStatus = 'queued' | 'running' | 'done' | 'error';

interface SiteQueueState {
  active: boolean;
  stage: 'idle' | 'fetching' | 'analyzing' | 'finalizing' | 'done' | 'stopped';
  snapshotId: string | null;
  siteNames: string[];
  statuses: Record<string, SiteQueueStatus>;
  errors: Record<string, string>;
  completed: number;
  total: number;
  currentSite: string;
}

const INITIAL_QUEUE_STATE: SiteQueueState = {
  active: false,
  stage: 'idle',
  snapshotId: null,
  siteNames: [],
  statuses: {},
  errors: {},
  completed: 0,
  total: 0,
  currentSite: '',
};

function normSiteKey(name: string): string {
  return name.toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
}

function stockStatusTextClass(status: ErpSiteAnalysis['materialCheck']['status']): string {
  switch (status) {
    case 'Shortage':
      return 'text-red-700';
    case 'Tight':
      return 'text-[#C2410C]';
    case 'Sufficient':
      return 'text-emerald-700';
    default:
      return 'text-slate-500';
  }
}

function suggestedActionToFlag(
  project: string,
  siteId: string,
  engineer: string,
  snapshotDate: string,
  action: ErpSiteSuggestedAction,
  idx: number
): ErpRedFlag {
  const safeId = `sa-${normSiteKey(project).slice(0, 14) || 'site'}-${idx}-${action.type}`;
  return {
    id: safeId,
    severity: action.type === 'blocker' ? 'High' : 'Medium',
    category: action.type === 'timer' ? 'Quality / Curing' : 'Slow Progress / Manpower',
    project,
    siteId,
    engineer,
    title: action.title,
    evidence: action.reason || `${project} (${snapshotDate})`,
    assumption: action.reason || action.title,
    suggestedActionType: action.type,
    suggestedTitle: action.title,
    ...(action.blockerCategory ? { blockerCategory: action.blockerCategory } : {}),
    ...(action.elementType ? { suggestedElementType: action.elementType } : {}),
    ...(action.elementLabel ? { suggestedElementLabel: action.elementLabel } : {}),
    ...(action.castDate ? { suggestedCastDate: action.castDate } : {}),
  };
}

function FullDsrHistoryDrawer({ reports }: { reports: ErpSiteReportEntry[] }) {
  if (reports.length === 0) {
    return (
      <div className="mt-2 pt-2.5 border-t border-slate-200 bg-slate-50/70 rounded-lg px-3 py-2.5 text-xs text-slate-500">
        No saved ERP daily reports found for this site.
      </div>
    );
  }
  return (
    <div className="mt-2 border-t border-slate-200 bg-slate-50/70 rounded-lg px-3 py-2.5 space-y-3 text-xs">
      {reports.map((rep, idx) => (
        <div
          key={rep.id || `${rep.date}-${idx}`}
          className={idx > 0 ? 'pt-3 border-t border-slate-200 space-y-1.5' : 'space-y-1.5'}
        >
          <div className="flex flex-wrap items-baseline justify-between gap-2">
            <span className="font-mono tabular-nums font-bold text-slate-900">
              {rep.date}
              {rep.daysSinceSnapshot === 0
                ? ' (Today)'
                : ` (${rep.daysSinceSnapshot}d ago)`}
            </span>
            <span className="text-[11px] font-mono text-slate-600">
              {[rep.status, rep.weather].filter(Boolean).join(' · ') || 'Saved'}
            </span>
          </div>

          {(rep.manpower || rep.manpowerNote) && (
            <p className="text-slate-700 leading-relaxed">
              <span className="font-semibold text-slate-900">Manpower:</span>{' '}
              {rep.manpower
                ? [
                    typeof rep.manpower.total === 'number' ? `Total ${rep.manpower.total}` : '',
                    typeof rep.manpower.skilled === 'number' ? `Skilled ${rep.manpower.skilled}` : '',
                    typeof rep.manpower.unskilled === 'number' ? `Unskilled ${rep.manpower.unskilled}` : '',
                    rep.manpower.details || '',
                  ]
                    .filter(Boolean)
                    .join(' · ')
                : rep.manpowerNote}
            </p>
          )}

          {rep.workCompleted.length > 0 && (
            <p className="text-slate-700 leading-relaxed">
              <span className="font-semibold text-slate-900">Work completed:</span>{' '}
              {rep.workCompleted.join('; ')}
            </p>
          )}

          {rep.workPlanToday.length > 0 && (
            <p className="text-slate-800 leading-relaxed">
              <span className="font-semibold text-[#C2410C]">Plan for report day:</span>{' '}
              {rep.workPlanToday.join('; ')}
            </p>
          )}

          {rep.workPlanTomorrow.length > 0 && (
            <p className="text-slate-700 leading-relaxed">
              <span className="font-semibold text-slate-900">Plan for next day:</span>{' '}
              {rep.workPlanTomorrow.join('; ')}
            </p>
          )}

          {rep.materialStock.length > 0 && (
            <p className="text-slate-700 leading-relaxed font-mono text-[11px]">
              <span className="font-sans font-semibold text-slate-900 text-xs">Material stock:</span>{' '}
              {rep.materialStock.join(' · ')}
            </p>
          )}

          {(rep.receivedItems.length > 0 || rep.receivedSummary) && (
            <p className="text-emerald-800 leading-relaxed">
              <span className="font-semibold">Received:</span>{' '}
              {rep.receivedItems.length > 0 ? rep.receivedItems.join(' · ') : rep.receivedSummary}
            </p>
          )}

          {(rep.consumedItems.length > 0 || rep.consumedSummary) && (
            <p className="text-slate-700 leading-relaxed">
              <span className="font-semibold text-slate-900">Consumed:</span>{' '}
              {rep.consumedItems.length > 0 ? rep.consumedItems.join(' · ') : rep.consumedSummary}
            </p>
          )}

          {rep.requirementItems.length > 0 && (
            <p className="text-[#C2410C] leading-relaxed">
              <span className="font-semibold">Requirements:</span>{' '}
              {rep.requirementItems.join(' · ')}
            </p>
          )}

          {rep.problems && (
            <p className="text-red-700 leading-relaxed">
              <span className="font-semibold">Problems:</span> {rep.problems}
            </p>
          )}

          {rep.decisions && (
            <p className="text-slate-700 leading-relaxed">
              <span className="font-semibold text-slate-900">Decisions:</span> {rep.decisions}
            </p>
          )}

          {rep.reviewNote && (
            <p className="text-slate-500 italic">Review: {rep.reviewNote}</p>
          )}

          {rep.rawFallbackText && (
            <p className="text-slate-500 leading-relaxed font-mono text-[11px] break-words">
              <span className="font-sans font-semibold text-slate-700">Extra DSR fields:</span>{' '}
              {rep.rawFallbackText}
            </p>
          )}
        </div>
      ))}
    </div>
  );
}

function formatRelativeTime(iso: string): string {
  const ms = Date.parse(iso);
  if (Number.isNaN(ms)) return '';
  const diffMin = Math.floor((Date.now() - ms) / 60_000);
  if (diffMin < 1) return 'just now';
  if (diffMin < 60) return `${diffMin}m ago`;
  const diffHr = Math.floor(diffMin / 60);
  if (diffHr < 24) return `${diffHr}h ago`;
  return new Date(ms).toLocaleDateString('en-GB', {
    day: 'numeric',
    month: 'short',
    hour: '2-digit',
    minute: '2-digit',
  });
}

function renderInlineMarkdown(text: string): ReactNode[] {
  const nodes: ReactNode[] = [];
  const pattern = /(\*\*[^*]+\*\*|_[^_]+_)/g;
  let lastIndex = 0;
  let match: RegExpExecArray | null;
  let key = 0;

  while ((match = pattern.exec(text)) !== null) {
    if (match.index > lastIndex) {
      nodes.push(text.slice(lastIndex, match.index));
    }
    const token = match[0];
    if (token.startsWith('**') && token.endsWith('**')) {
      nodes.push(
        <strong key={`b-${key++}`} className="font-semibold text-slate-900">
          {token.slice(2, -2)}
        </strong>
      );
    } else if (token.startsWith('_') && token.endsWith('_')) {
      nodes.push(
        <em key={`i-${key++}`} className="italic text-slate-600">
          {token.slice(1, -1)}
        </em>
      );
    } else {
      nodes.push(token);
    }
    lastIndex = match.index + token.length;
  }

  if (lastIndex < text.length) {
    nodes.push(text.slice(lastIndex));
  }
  return nodes;
}

/**
 * Safe React-based markdown renderer (zero dangerouslySetInnerHTML).
 */
function SafeSummaryMarkdown({ markdown }: { markdown?: string | null }) {
  const lines = (markdown ?? '').split(/\r?\n/);
  const blocks: ReactNode[] = [];
  let listBuffer: string[] = [];
  let key = 0;

  const flushList = () => {
    if (listBuffer.length === 0) return;
    blocks.push(
      <ul key={`ul-${key++}`} className="space-y-1.5 pl-4 list-disc text-sm text-slate-700 leading-relaxed">
        {listBuffer.map((item, idx) => (
          <li key={idx}>{renderInlineMarkdown(item)}</li>
        ))}
      </ul>
    );
    listBuffer = [];
  };

  for (const rawLine of lines) {
    const line = rawLine.trim();
    if (!line) {
      flushList();
      continue;
    }

    const headingMatch = /^(#{1,3})\s+(.+)$/.exec(line);
    if (headingMatch) {
      flushList();
      blocks.push(
        <h3
          key={`h-${key++}`}
          className="text-sm font-bold text-slate-900 pt-2 first:pt-0 tracking-tight"
        >
          {renderInlineMarkdown(headingMatch[2])}
        </h3>
      );
      continue;
    }

    const bulletMatch = /^[-*•]\s+(.+)$/.exec(line);
    if (bulletMatch) {
      listBuffer.push(bulletMatch[1]);
      continue;
    }

    flushList();
    blocks.push(
      <p key={`p-${key++}`} className="text-sm text-slate-700 leading-relaxed">
        {renderInlineMarkdown(line)}
      </p>
    );
  }
  flushList();

  if (blocks.length === 0) {
    return <p className="text-sm text-slate-500">No executive summary available yet.</p>;
  }

  return <div className="space-y-2.5">{blocks}</div>;
}

function severityTextClass(severity: ErpActionPriority | ErpRedFlagSeverity): string {
  switch (severity) {
    case 'Critical':
      return 'text-red-700';
    case 'High':
      return 'text-[#C2410C]';
    case 'Medium':
      return 'text-amber-700';
    default:
      return 'text-slate-600';
  }
}

function dispatchPriorityTextClass(priority: ErpDispatchPriority): string {
  switch (priority) {
    case 'Concrete Pour':
      return 'text-[#EA580C]';
    case 'Pinned':
      return 'text-[#0F172A]';
    case 'Hold Point':
      return 'text-[#C2410C]';
    case 'Blocker':
      return 'text-red-700';
    case 'Stale DSR':
      return 'text-amber-700';
    default:
      return 'text-slate-600';
  }
}

const MANUAL_PINS_STORAGE_PREFIX = 'jcg-erp-manual-pins-v1:';

function readManualPinsFromStorage(dateKey: string): ErpAppointmentPin[] {
  try {
    const raw = window.localStorage.getItem(`${MANUAL_PINS_STORAGE_PREFIX}${dateKey}`);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? (parsed as ErpAppointmentPin[]) : [];
  } catch {
    return [];
  }
}

function writeManualPinsToStorage(dateKey: string, pins: ErpAppointmentPin[]): void {
  try {
    window.localStorage.setItem(`${MANUAL_PINS_STORAGE_PREFIX}${dateKey}`, JSON.stringify(pins));
  } catch {
    // Ignore storage quota errors
  }
}

async function buildAuthHeaders(): Promise<Record<string, string>> {
  const headers: Record<string, string> = {
    Accept: 'application/json',
  };
  if (supabase) {
    const { data } = await supabase.auth.getSession();
    const token = data.session?.access_token;
    if (token) {
      headers.Authorization = `Bearer ${token}`;
    }
  }
  return headers;
}

function ExpandableSection({
  title,
  count,
  icon,
  defaultOpen = false,
  children,
}: {
  title: string;
  count: number;
  icon: ReactNode;
  defaultOpen?: boolean;
  children: ReactNode;
}) {
  const [open, setOpen] = useState(defaultOpen);
  return (
    <div className="border border-slate-200 rounded-xl overflow-hidden bg-white">
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        aria-expanded={open}
        className="w-full min-h-[48px] px-4 py-3 flex items-center justify-between gap-3 text-left hover:bg-slate-50 transition-colors cursor-pointer"
      >
        <span className="flex items-center gap-2.5 min-w-0">
          <span className="text-slate-500 shrink-0">{icon}</span>
          <span className="text-sm font-semibold text-slate-900 truncate">{title}</span>
          <span className="font-mono text-xs tabular-nums text-slate-500 shrink-0">
            · {count}
          </span>
        </span>
        {open ? (
          <ChevronUp className="w-4 h-4 text-slate-400 shrink-0" aria-hidden="true" />
        ) : (
          <ChevronDown className="w-4 h-4 text-slate-400 shrink-0" aria-hidden="true" />
        )}
      </button>
      {open && <div className="border-t border-slate-200 p-4 bg-slate-50/40">{children}</div>}
    </div>
  );
}

type ConvertActionKind = 'blocker' | 'timer' | 'note';

function sitePlanToConvertibleFlag(plan: ErpSitePlan): ErpRedFlag {
  return {
    id: plan.id,
    severity:
      plan.daysSinceLastReport !== null && plan.daysSinceLastReport >= 3
        ? 'High'
        : 'Medium',
    category: plan.suggestedActionType === 'timer' ? 'Quality / Curing' : 'Slow Progress / Manpower',
    project: plan.project,
    siteId: plan.siteId,
    engineer: plan.engineer,
    title: plan.suggestedTitle || plan.stageSummary || plan.project,
    evidence: [
      plan.lastReportDate ? `Last report ${plan.lastReportDate}` : '',
      plan.stageSummary,
      plan.matchedSopCodes.length > 0 ? `SOP: ${plan.matchedSopCodes.join(', ')}` : '',
    ]
      .filter(Boolean)
      .join(' · '),
    assumption: plan.engineerDirective,
    suggestedActionType: plan.suggestedActionType,
    suggestedTitle: plan.suggestedTitle || plan.stageSummary || plan.project,
    ...(plan.blockerCategory ? { blockerCategory: plan.blockerCategory } : {}),
    ...(plan.suggestedElementType ? { suggestedElementType: plan.suggestedElementType } : {}),
    ...(plan.suggestedElementLabel ? { suggestedElementLabel: plan.suggestedElementLabel } : {}),
    ...(plan.suggestedCastDate ? { suggestedCastDate: plan.suggestedCastDate } : {}),
  };
}

function shouldOfferTimerForPlan(plan: ErpSitePlan): boolean {
  if (plan.suggestedActionType === 'timer') return true;
  return plan.matchedSopCodes.some((code) => {
    const upper = code.toUpperCase();
    return (
      upper.includes('CURING') ||
      upper === 'HP-04' ||
      upper === 'HP-05' ||
      upper === 'HP-06'
    );
  });
}

type ErpSubTab = 'schedule' | 'sites' | 'alerts' | 'more';

function readApiError(raw: unknown, fallback: string): string {
  if (typeof raw === 'string' && raw.trim()) return raw;
  if (raw && typeof raw === 'object') {
    const obj = raw as { code?: unknown; message?: unknown };
    const msg = typeof obj.message === 'string' && obj.message.trim() ? obj.message.trim() : '';
    const code = typeof obj.code === 'string' && obj.code.trim() ? obj.code.trim() : '';
    if (msg && code) return `${msg} (${code})`;
    if (msg) return msg;
    if (code) return code;
  }
  return fallback;
}

const ERP_SUBTAB_STORAGE_KEY = 'jcg_erp_subtab';

function readErpSubTabFromStorage(): ErpSubTab {
  if (typeof window === 'undefined') return 'alerts';
  try {
    const raw = window.localStorage.getItem(ERP_SUBTAB_STORAGE_KEY);
    if (raw === 'schedule' || raw === 'sites' || raw === 'alerts' || raw === 'more') {
      return raw;
    }
  } catch {
    // Ignore storage access errors (private mode, sandboxed iframe).
  }
  return 'alerts';
}

export function ErpInsightsTab({
  useSupabase,
  sites = [],
  logDate,
  onApplyActions,
  onSnapshotDigest,
}: ErpInsightsTabProps) {
  const [erpSubTab, setErpSubTab] = useState<ErpSubTab>(() => readErpSubTabFromStorage());
  const [loading, setLoading] = useState(true);
  const [syncing, setSyncing] = useState(false);
  const [schemaReady, setSchemaReady] = useState(true);
  const [erpConfigured, setErpConfigured] = useState(true);
  const [latest, setLatest] = useState<ErpSnapshotRow | null>(null);
  const [history, setHistory] = useState<ErpSnapshotRow[]>([]);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [warningMessage, setWarningMessage] = useState<string | null>(null);
  const [successMessage, setSuccessMessage] = useState<string | null>(null);

  // Copy feedback state
  const [copiedKey, setCopiedKey] = useState<string | null>(null);
  const copyTimerRef = useRef<number | null>(null);

  // 1-tap PM Command conversion state
  const [pendingActionKey, setPendingActionKey] = useState<string | null>(null);
  const [addedKeys, setAddedKeys] = useState<Record<string, boolean>>({});
  const [pickerState, setPickerState] = useState<{
    flagId: string;
    kind: ConvertActionKind;
    siteId: string;
    flag?: ErpRedFlag;
  } | null>(null);
  const [actionErrorByFlag, setActionErrorByFlag] = useState<Record<string, string>>({});
  const [showAllSitePlans, setShowAllSitePlans] = useState(false);

  // Per-site step-by-step live queue, single-site re-analyze, and full DSR drawers
  const [queueState, setQueueState] = useState<SiteQueueState>(INITIAL_QUEUE_STATE);
  const queueStopRef = useRef(false);
  const [reanalyzingSite, setReanalyzingSite] = useState<Record<string, boolean>>({});
  const [expandedDsrSites, setExpandedDsrSites] = useState<Record<string, boolean>>({});
  const [finalizing, setFinalizing] = useState(false);

  // Dispatch schedule filter, Today/Tomorrow toggle, diagnostics drawer, and manual time-pinned appointments
  const [scheduleDay, setScheduleDay] = useState<'today' | 'tomorrow'>('today');
  const [selectedEngineer, setSelectedEngineer] = useState<string>('ALL');
  const [showDiagnostics, setShowDiagnostics] = useState(false);
  const [showPinForm, setShowPinForm] = useState(false);
  const pinDateKey = logDate || latest?.snapshot_date || new Date().toISOString().slice(0, 10);
  const [manualPins, setManualPins] = useState<ErpAppointmentPin[]>(() =>
    typeof window === 'undefined' ? [] : readManualPinsFromStorage(pinDateKey)
  );
  const [pinsDirty, setPinsDirty] = useState(false);
  const [pinEngineer, setPinEngineer] = useState('');
  const [pinProject, setPinProject] = useState('');
  const [pinStart, setPinStart] = useState('10:00');
  const [pinEnd, setPinEnd] = useState('11:30');
  const [pinReason, setPinReason] = useState('');

  useEffect(() => {
    setManualPins(readManualPinsFromStorage(pinDateKey));
    setPinsDirty(false);
  }, [pinDateKey]);

  const handleSelectSubTab = useCallback((nextTab: ErpSubTab) => {
    setErpSubTab(nextTab);
    try {
      window.localStorage.setItem(ERP_SUBTAB_STORAGE_KEY, nextTab);
    } catch {
      // Ignore storage access errors.
    }
  }, []);

  useEffect(() => {
    return () => {
      if (copyTimerRef.current !== null) {
        window.clearTimeout(copyTimerRef.current);
      }
    };
  }, []);

  const handleCopyText = useCallback(async (key: string, text: string) => {
    if (!text.trim()) return;
    try {
      await navigator.clipboard.writeText(text);
      setCopiedKey(key);
      if (copyTimerRef.current !== null) window.clearTimeout(copyTimerRef.current);
      copyTimerRef.current = window.setTimeout(() => setCopiedKey(null), 2000);
    } catch {
      setErrorMessage('Clipboard access was blocked by the browser. Select and copy manually.');
    }
  }, []);

  const loadLatest = useCallback(async () => {
    setLoading(true);
    setErrorMessage(null);
    const controller = new AbortController();
    const timer = window.setTimeout(() => controller.abort(), CLIENT_LOAD_TIMEOUT_MS);
    try {
      const headers = await buildAuthHeaders();
      const resp = await fetch('/api/erp/latest', {
        method: 'GET',
        headers,
        signal: controller.signal,
      });
      const json = (await resp.json().catch(() => ({}))) as {
        error?: string;
        schemaReady?: boolean;
        erpConfigured?: boolean;
        latest?: ErpSnapshotRow | null;
        history?: ErpSnapshotRow[];
      };

      if (typeof json.erpConfigured === 'boolean') {
        setErpConfigured(json.erpConfigured);
      }
      if (typeof json.schemaReady === 'boolean') {
        setSchemaReady(json.schemaReady);
      }

      if (!resp.ok) {
        setErrorMessage(readApiError(json.error, 'Could not load ERP snapshots.'));
        return;
      }

      const nextLatest = json.latest ?? null;
      const nextHistory = Array.isArray(json.history) ? json.history : [];
      setLatest(nextLatest);
      setHistory(nextHistory);
      setSelectedId((prev) =>
        prev && nextHistory.some((row) => row.id === prev) ? prev : nextLatest?.id ?? null
      );
    } catch (err) {
      if (err instanceof Error && err.name === 'AbortError') {
        setErrorMessage('Loading ERP snapshots timed out. Please retry.');
      } else {
        setErrorMessage('Unable to reach /api/erp/latest. Please retry.');
      }
    } finally {
      window.clearTimeout(timer);
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadLatest();
  }, [loadLatest, useSupabase]);

  const applySiteAnalysisLocally = useCallback(
    (snapshotId: string, projectName: string, analysis: ErpSiteAnalysis) => {
      const mergeRow = (row: ErpSnapshotRow): ErpSnapshotRow => {
        if (row.id !== snapshotId) return row;
        const targetNorm = normSiteKey(projectName);
        const nextAnalyses: Record<string, ErpSiteAnalysis> = {
          ...(row.raw_digest.siteAnalyses ?? {}),
          [projectName]: analysis,
        };
        const updatedPlan: ErpSitePlan = {
          id: `sp-ai-${targetNorm.slice(0, 16) || 'x'}`,
          project: analysis.project,
          siteId: analysis.siteId,
          engineer: analysis.engineer,
          lastReportDate: analysis.latestReportDate || '',
          daysSinceLastReport: analysis.daysSinceLastReport,
          stageSummary: analysis.stageSummary,
          matchedSopCodes: analysis.matchedSopCodes,
          actionPlan: analysis.checklist.map(
            (c) => `[${c.source}${c.sopCode ? ` ${c.sopCode}` : ''}] ${c.text}`
          ),
          engineerDirective: analysis.engineerDirective,
          nextChecks: analysis.watchOuts.map((w) => `[${w.source}] ${w.text}`),
          suggestedActionType: analysis.suggestedActions[0]?.type || 'note',
          suggestedTitle: analysis.suggestedActions[0]?.title || analysis.headline,
          ...(analysis.suggestedActions[0]?.blockerCategory
            ? { blockerCategory: analysis.suggestedActions[0].blockerCategory }
            : {}),
          ...(analysis.concreteDetected.detected && analysis.concreteDetected.elementType
            ? { suggestedElementType: analysis.concreteDetected.elementType }
            : {}),
          ...(analysis.concreteDetected.detected && analysis.concreteDetected.elementLabel
            ? { suggestedElementLabel: analysis.concreteDetected.elementLabel }
            : {}),
          ...(analysis.concreteDetected.detected && analysis.concreteDetected.estimatedCastDate
            ? { suggestedCastDate: analysis.concreteDetected.estimatedCastDate }
            : {}),
        };
        const prevBrief = row.raw_digest.pmBriefing;
        let nextBrief = prevBrief;
        if (prevBrief) {
          const prevPlans = prevBrief.sitePlans ?? [];
          const idx = prevPlans.findIndex((p) => normSiteKey(p.project) === targetNorm);
          const nextPlans = [...prevPlans];
          if (idx >= 0) nextPlans[idx] = updatedPlan;
          else nextPlans.push(updatedPlan);
          nextBrief = { ...prevBrief, sitePlans: nextPlans };
        }
        return {
          ...row,
          raw_digest: {
            ...row.raw_digest,
            siteAnalyses: nextAnalyses,
            ...(nextBrief ? { pmBriefing: nextBrief } : {}),
          },
        };
      };
      setLatest((prev) => (prev ? mergeRow(prev) : prev));
      setHistory((prev) => prev.map(mergeRow));
    },
    []
  );

  const runFinalizeDispatch = useCallback(
    async (snapshotId: string, pinsToSend: ErpAppointmentPin[]) => {
      setFinalizing(true);
      setQueueState((prev) => ({
        ...prev,
        active: true,
        stage: 'finalizing',
        currentSite: 'Building engineer schedules…',
      }));

      const controller = new AbortController();
      const timer = window.setTimeout(() => controller.abort(), CLIENT_SYNC_TIMEOUT_MS);
      try {
        const headers = {
          ...(await buildAuthHeaders()),
          'Content-Type': 'application/json',
        };
        const resp = await fetch('/api/erp/sync', {
          method: 'POST',
          headers,
          body: JSON.stringify({
            action: 'finalize-dispatch',
            snapshotId,
            manualPins: pinsToSend,
          }),
          signal: controller.signal,
        });
        const json = (await resp.json().catch(() => ({}))) as {
          error?: string;
          snapshot?: ErpSnapshotRow;
          aiWarning?: string;
          ragIndexedCount?: number;
          ragEmbeddedCount?: number;
          ragSchemaReady?: boolean;
        };
        if (!resp.ok) {
          setWarningMessage(
            readApiError(
              json.error,
              'Per-site analyses saved, but final schedule synthesis failed.'
            )
          );
          return { ok: false, ragNote: '' };
        }
        if (json.snapshot) {
          const saved = json.snapshot;
          setLatest(saved);
          setSelectedId(saved.id);
          setPinsDirty(false);
          setHistory((prev) => [saved, ...prev.filter((row) => row.id !== saved.id)].slice(0, 20));
        }
        let ragNote = '';
        if (json.ragSchemaReady === false) {
          setWarningMessage((prev) => {
            const note =
              'RAG sync needs one-time SQL update: run supabase/migrations/20261231_rag_erp_source_type.sql in Supabase SQL Editor.';
            return prev ? `${prev} · ${note}` : note;
          });
        } else if (typeof json.ragIndexedCount === 'number' && json.ragIndexedCount > 0) {
          ragNote = ` · Synced ${json.ragIndexedCount} ERP chunks to RAG${
            typeof json.ragEmbeddedCount === 'number' && json.ragEmbeddedCount > 0
              ? ` (${json.ragEmbeddedCount} embedded)`
              : ''
          }`;
        }
        if (json.aiWarning) {
          setWarningMessage((prev) =>
            prev ? `${prev} · Schedule note: ${json.aiWarning}` : `Schedule note: ${json.aiWarning}`
          );
        }
        return { ok: true, ragNote };
      } catch {
        setWarningMessage('Per-site analyses saved, but schedule rebuild timed out.');
        return { ok: false, ragNote: '' };
      } finally {
        window.clearTimeout(timer);
        setFinalizing(false);
      }
    },
    []
  );

  const analyzeOneSiteRequest = useCallback(
    async (snapshotId: string, projectName: string, slotHint: number) => {
      const controller = new AbortController();
      const timer = window.setTimeout(() => controller.abort(), CLIENT_SITE_TIMEOUT_MS);
      try {
        const headers = {
          ...(await buildAuthHeaders()),
          'Content-Type': 'application/json',
        };
        const resp = await fetch('/api/erp/sync', {
          method: 'POST',
          headers,
          body: JSON.stringify({
            action: 'analyze-site',
            snapshotId,
            projectName,
            slotHint,
          }),
          signal: controller.signal,
        });
        const json = (await resp.json().catch(() => ({}))) as {
          error?: string;
          siteAnalysis?: ErpSiteAnalysis;
          aiWarning?: string;
        };
        if (!resp.ok || !json.siteAnalysis) {
          return {
            ok: false as const,
            error: readApiError(json.error, `Failed to analyze ${projectName}`),
          };
        }
        applySiteAnalysisLocally(snapshotId, projectName, json.siteAnalysis);
        return {
          ok: true as const,
          analysis: json.siteAnalysis,
          ...(json.aiWarning ? { aiWarning: json.aiWarning } : {}),
        };
      } catch (err) {
        return {
          ok: false as const,
          error:
            err instanceof Error && err.name === 'AbortError'
              ? `Timed out analyzing ${projectName}`
              : `Network error analyzing ${projectName}`,
        };
      } finally {
        window.clearTimeout(timer);
      }
    },
    [applySiteAnalysisLocally]
  );

  const runSiteQueue = useCallback(
    async (
      snapshotId: string,
      names: string[],
      initialStatuses?: Record<string, SiteQueueStatus>,
      baseErrors?: Record<string, string>
    ) => {
      if (names.length === 0) {
        await runFinalizeDispatch(snapshotId, manualPins);
        setQueueState((prev) => ({ ...prev, active: false, stage: 'done', currentSite: '' }));
        return;
      }

      queueStopRef.current = false;
      const startStatuses: Record<string, SiteQueueStatus> = { ...(initialStatuses ?? {}) };
      for (const n of names) startStatuses[n] = 'queued';
      const nextErrors: Record<string, string> = { ...(baseErrors ?? {}) };
      for (const n of names) delete nextErrors[n];

      const total = Object.keys(startStatuses).length || names.length;
      const alreadyDone = Object.values(startStatuses).filter((s) => s === 'done').length;

      setQueueState({
        active: true,
        stage: 'analyzing',
        snapshotId,
        siteNames: Object.keys(startStatuses).length > 0 ? Object.keys(startStatuses) : names,
        statuses: startStatuses,
        errors: nextErrors,
        completed: alreadyDone,
        total,
        currentSite: names[0] || '',
      });

      let cursor = 0;
      const warningsCollected: string[] = [];
      let failedCount = 0;

      const worker = async () => {
        while (!queueStopRef.current) {
          const myIdx = cursor++;
          if (myIdx >= names.length) return;
          const siteName = names[myIdx];

          setQueueState((prev) => ({
            ...prev,
            currentSite: siteName,
            statuses: { ...prev.statuses, [siteName]: 'running' },
          }));

          const result = await analyzeOneSiteRequest(snapshotId, siteName, myIdx);

          if (result.ok) {
            if (result.aiWarning) warningsCollected.push(result.aiWarning);
            setQueueState((prev) => ({
              ...prev,
              completed: prev.completed + 1,
              statuses: { ...prev.statuses, [siteName]: 'done' },
            }));
          } else {
            failedCount++;
            setQueueState((prev) => ({
              ...prev,
              completed: prev.completed + 1,
              statuses: { ...prev.statuses, [siteName]: 'error' },
              errors: { ...prev.errors, [siteName]: result.error },
            }));
          }
        }
      };

      const workerCount = Math.min(SITE_QUEUE_CONCURRENCY, names.length);
      await Promise.all(Array.from({ length: workerCount }, () => worker()));

      if (queueStopRef.current) {
        setQueueState((prev) => ({
          ...prev,
          active: false,
          stage: 'stopped',
          currentSite: 'Paused by PM',
        }));
        setWarningMessage('Per-site analysis paused. Completed sites are saved.');
        return;
      }

      if (warningsCollected.length > 0) {
        setWarningMessage(
          `${warningsCollected.length} site(s) used deterministic SOP fallback (AI busy). Tap Re-analyze on any site to retry.`
        );
      }
      if (failedCount > 0) {
        setWarningMessage(
          `${failedCount} site(s) failed to analyze. Tap Retry Failed or Re-analyze per site.`
        );
      }

      const finalized = await runFinalizeDispatch(snapshotId, manualPins);
      setQueueState((prev) => ({
        ...prev,
        active: false,
        stage: 'done',
        currentSite: '',
      }));
      setSuccessMessage(
        (failedCount > 0
          ? `Analyzed ${names.length - failedCount}/${names.length} sites and rebuilt engineer schedule`
          : `Analyzed all ${names.length} site(s) step-by-step and built today's engineer schedule`) +
          `${finalized.ragNote}.`
      );
    },
    [analyzeOneSiteRequest, manualPins, runFinalizeDispatch]
  );

  const handleSyncNow = async () => {
    if (syncing || queueState.active) return;
    setSyncing(true);
    setErrorMessage(null);
    setWarningMessage(null);
    setSuccessMessage(null);
    setQueueState({
      ...INITIAL_QUEUE_STATE,
      active: true,
      stage: 'fetching',
      currentSite: 'Fetching Jadan ERP reports…',
    });

    const controller = new AbortController();
    const timer = window.setTimeout(() => controller.abort(), CLIENT_SYNC_TIMEOUT_MS);
    try {
      const headers = {
        ...(await buildAuthHeaders()),
        'Content-Type': 'application/json',
      };
      const resp = await fetch('/api/erp/sync', {
        method: 'POST',
        headers,
        body: JSON.stringify({ action: 'fetch', manualPins }),
        signal: controller.signal,
      });
      const json = (await resp.json().catch(() => ({}))) as {
        error?: string;
        schemaReady?: boolean;
        snapshot?: ErpSnapshotRow;
        siteNames?: string[];
        erpWarnings?: string[];
        crossCheckWarning?: string;
      };

      if (json.schemaReady === false) {
        setSchemaReady(false);
      }

      if (!resp.ok || !json.snapshot) {
        setErrorMessage(
          readApiError(json.error, 'ERP sync failed. Please check server configuration.')
        );
        setQueueState(INITIAL_QUEUE_STATE);
        return;
      }

      const saved = json.snapshot;
      setSchemaReady(true);
      setLatest(saved);
      setSelectedId(saved.id);
      setAddedKeys({});
      setPinsDirty(false);
      setHistory((prev) => [saved, ...prev.filter((row) => row.id !== saved.id)].slice(0, 20));

      const warnings: string[] = [];
      if (json.crossCheckWarning) warnings.push(json.crossCheckWarning);
      if (Array.isArray(json.erpWarnings) && json.erpWarnings.length > 0) {
        warnings.push(`Partial ERP endpoints: ${json.erpWarnings.join(', ')}`);
      }
      if (warnings.length > 0) {
        setWarningMessage(warnings.join(' · '));
      }

      const names =
        Array.isArray(json.siteNames) && json.siteNames.length > 0
          ? json.siteNames
          : (saved.raw_digest.activeProjects ?? []).map((p) => p.name);

      setSyncing(false);
      await runSiteQueue(saved.id, names);
    } catch (err) {
      setQueueState(INITIAL_QUEUE_STATE);
      if (err instanceof Error && err.name === 'AbortError') {
        setErrorMessage('ERP fetch timed out after 58s. Please try again in a moment.');
      } else {
        setErrorMessage('Network error while fetching Jadan ERP.');
      }
    } finally {
      window.clearTimeout(timer);
      setSyncing(false);
    }
  };

  const handleStopQueue = () => {
    queueStopRef.current = true;
  };

  const handleRetryFailedSites = async () => {
    if (!queueState.snapshotId || queueState.active) return;
    const failedNames = Object.entries(queueState.statuses)
      .filter(([, s]) => s === 'error' || s === 'queued')
      .map(([name]) => name);
    if (failedNames.length === 0) return;
    setErrorMessage(null);
    await runSiteQueue(queueState.snapshotId, failedNames, queueState.statuses, queueState.errors);
  };

  const handleReanalyzeSite = async (projectName: string) => {
    if (!activeSnapshot || reanalyzingSite[projectName]) return;
    setReanalyzingSite((prev) => ({ ...prev, [projectName]: true }));
    setErrorMessage(null);
    const slotHint = Math.floor(Math.random() * 7);
    try {
      const result = await analyzeOneSiteRequest(activeSnapshot.id, projectName, slotHint);
      if (!result.ok) {
        setErrorMessage(result.error);
      } else if (result.aiWarning) {
        setWarningMessage(result.aiWarning);
      } else {
        setSuccessMessage(`Re-analyzed ${projectName} using its last 3 DSRs.`);
      }
    } finally {
      setReanalyzingSite((prev) => ({ ...prev, [projectName]: false }));
    }
  };

  const handleRebuildScheduleOnly = async () => {
    if (!activeSnapshot || finalizing || queueState.active) return;
    setErrorMessage(null);
    setSuccessMessage(null);
    const finalized = await runFinalizeDispatch(activeSnapshot.id, manualPins);
    setQueueState((prev) => ({ ...prev, active: false, stage: 'done', currentSite: '' }));
    if (finalized.ok) {
      setSuccessMessage(
        `Rebuilt today's engineer schedule from saved per-site analyses${finalized.ragNote}.`
      );
    }
  };

  const activeSnapshot = useMemo(() => {
    if (!selectedId) return latest;
    return history.find((row) => row.id === selectedId) ?? latest;
  }, [history, latest, selectedId]);

  const activeSites = useMemo(() => sites.filter((s) => s.is_active), [sites]);
  const siteById = useMemo(() => new Map(activeSites.map((s) => [s.id, s])), [activeSites]);

  const resolveFlagSiteId = useCallback(
    (flag: ErpRedFlag): string => {
      if (flag.siteId && siteById.has(flag.siteId)) return flag.siteId;
      const target = flag.project.toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
      if (!target) return '';
      const exact = activeSites.find(
        (s) => s.name.toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim() === target
      );
      if (exact) return exact.id;
      const subMatches = activeSites.filter((s) => {
        const sn = s.name.toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
        return sn.length >= 4 && (target.includes(sn) || (target.length >= 4 && sn.includes(target)));
      });
      return subMatches.length === 1 ? subMatches[0].id : '';
    },
    [activeSites, siteById]
  );

  const executeFlagConversion = useCallback(
    async (flag: ErpRedFlag, kind: ConvertActionKind, explicitSiteId?: string) => {
      if (!onApplyActions || !activeSnapshot) return;
      const chosenSiteId = explicitSiteId || resolveFlagSiteId(flag);
      if (!chosenSiteId) {
        if (activeSites.length > 0) {
          setPickerState({
            flagId: flag.id,
            kind,
            siteId: activeSites[0].id,
            flag,
          });
          setActionErrorByFlag((prev) => ({
            ...prev,
            [flag.id]: 'Select a PM Command site below to confirm.',
          }));
        } else {
          setActionErrorByFlag((prev) => ({
            ...prev,
            [flag.id]: 'No active PM Command sites available.',
          }));
        }
        return;
      }

      const site = siteById.get(chosenSiteId);
      const actionKey = `${activeSnapshot.id}:${flag.id}:${kind}`;
      const effectiveDate = logDate || activeSnapshot.snapshot_date;
      const titleText = (flag.suggestedTitle || flag.title).slice(0, 120);

      let payload: AiChatAction;
      if (kind === 'blocker') {
        payload = {
          id: `erp-blk-${Date.now()}-${flag.id}`,
          type: 'create_blocker',
          label: `Blocker: ${titleText}`,
          detail: flag.evidence || flag.assumption,
          siteId: chosenSiteId,
          siteName: site?.name || flag.project,
          category: flag.blockerCategory ?? 'General',
          title: titleText,
          assignedTo: site?.engineer_name || flag.engineer || 'PM',
          dueDate: null,
        };
      } else if (kind === 'timer') {
        payload = {
          id: `erp-tmr-${Date.now()}-${flag.id}`,
          type: 'create_curing_timer',
          label: `Timer: ${flag.suggestedElementLabel || titleText}`,
          detail: flag.evidence,
          siteId: chosenSiteId,
          siteName: site?.name || flag.project,
          elementType: flag.suggestedElementType ?? 'Slab',
          elementLabel: (flag.suggestedElementLabel || titleText).slice(0, 80),
          castDate: flag.suggestedCastDate || activeSnapshot.snapshot_date,
        };
      } else {
        payload = {
          id: `erp-note-${Date.now()}-${flag.id}`,
          type: 'append_site_note',
          label: `Site note: ${site?.name || flag.project}`,
          detail: titleText,
          siteId: chosenSiteId,
          siteName: site?.name || flag.project,
          noteField: 'pm_log_note',
          text: `[ERP ${activeSnapshot.snapshot_date}] ${titleText}`,
        };
      }

      setPendingActionKey(actionKey);
      setActionErrorByFlag((prev) => {
        const next = { ...prev };
        delete next[flag.id];
        return next;
      });

      try {
        await onApplyActions([payload], { targetDate: effectiveDate });
        setAddedKeys((prev) => ({ ...prev, [actionKey]: true }));
        setPickerState((prev) => (prev?.flagId === flag.id ? null : prev));
      } catch {
        setActionErrorByFlag((prev) => ({
          ...prev,
          [flag.id]: 'Failed to save to PM Command. Please retry.',
        }));
      } finally {
        setPendingActionKey(null);
      }
    },
    [activeSites, activeSnapshot, logDate, onApplyActions, resolveFlagSiteId, siteById]
  );

  const digest: ErpCompactDigest | null = activeSnapshot?.raw_digest ?? null;
  const erpDocuments = digest?.documents ?? [];
  const erpIssueRecords = digest?.issueCompletionRecords ?? [];

  useEffect(() => {
    if (onSnapshotDigest) {
      onSnapshotDigest(digest);
    }
  }, [digest, onSnapshotDigest]);
  const metrics = activeSnapshot?.metrics ?? {
    activeProjects: 0,
    todayReportsCount: 0,
    awaitingPmCount: 0,
    lowStockCount: 0,
    transfersWaiting: 0,
    pendingLeaveCount: 0,
    pendingVerificationsCount: 0,
    unreadNotificationsCount: 0,
  };
  const actionItems: ErpActionItem[] = Array.isArray(activeSnapshot?.action_items)
    ? activeSnapshot!.action_items
    : [];

  const pmBriefing: ErpPmBriefing | null = digest?.pmBriefing ?? null;
  const reportDiagnostics: ErpReportDiagnostics | null = digest?.reportDiagnostics ?? null;
  const missingReports: ErpDigestMissingReport[] = digest?.missingTodayReports ?? [];
  const sevenDayTrends: ErpDigestProjectTrend[] = digest?.sevenDayTrends ?? [];
  const lastSiteReports: ErpDigestLastSiteReport[] = digest?.lastSiteReports ?? [];
  const redFlags: ErpRedFlag[] = pmBriefing?.redFlags ?? [];
  const sitePlans: ErpSitePlan[] = pmBriefing?.sitePlans ?? [];
  const engineerDispatches: ErpEngineerDispatch[] = pmBriefing?.engineerDispatches ?? [];
  const snapshotPins: ErpAppointmentPin[] =
    pmBriefing?.pinnedAppointments ?? digest?.pinnedAppointments ?? [];
  const autoPins = snapshotPins.filter((p) => p.source !== 'Manual');
  const combinedPins: ErpAppointmentPin[] = [...manualPins, ...autoPins].sort((a, b) =>
    a.startTime.localeCompare(b.startTime)
  );
  const engineerDirectives: ErpEngineerDirective[] = pmBriefing?.engineerDirectives ?? [];
  const simonBrief: ErpSimonBrief | null = pmBriefing?.simonBrief ?? null;
  const procurementList: ErpProcurementList | null = pmBriefing?.procurementList ?? null;
  const crossCheckFindings: ErpCrossCheckFinding[] = pmBriefing?.crossCheckFindings ?? [];
  const visibleSitePlans = showAllSitePlans ? sitePlans : sitePlans.slice(0, 6);

  const siteAnalysisByNorm = useMemo(() => {
    const map = new Map<string, ErpSiteAnalysis>();
    for (const [key, val] of Object.entries(digest?.siteAnalyses ?? {})) {
      map.set(normSiteKey(key), val);
    }
    return map;
  }, [digest?.siteAnalyses]);

  const siteHistoryByNorm = useMemo(() => {
    const map = new Map<string, ErpSiteReportEntry[]>();
    for (const [key, val] of Object.entries(digest?.siteReportHistories ?? {})) {
      map.set(normSiteKey(key), val);
    }
    return map;
  }, [digest?.siteReportHistories]);

  const failedQueueCount = useMemo(
    () =>
      Object.values(queueState.statuses).filter((s) => s === 'error' || s === 'queued').length,
    [queueState.statuses]
  );

  const scheduleSnapshotDate = activeSnapshot?.snapshot_date || logDate || new Date().toISOString().slice(0, 10);
  const tomorrowScheduleDate = useMemo(
    () => addDaysISO(scheduleSnapshotDate, 1),
    [scheduleSnapshotDate]
  );

  const computedTomorrowPlan = useMemo(() => {
    const savedDispatches = pmBriefing?.tomorrowEngineerDispatches;
    const savedDirectives = pmBriefing?.tomorrowEngineerDirectives;
    if (savedDispatches && savedDispatches.length > 0) {
      return {
        targetDate: tomorrowScheduleDate,
        engineerDispatches: savedDispatches,
        engineerDirectives: savedDirectives ?? [],
      };
    }
    return buildTomorrowEngineerPlan({
      snapshotDate: scheduleSnapshotDate,
      digest,
      todayDispatches: engineerDispatches,
      todayDirectives: engineerDirectives,
    });
  }, [
    digest,
    engineerDirectives,
    engineerDispatches,
    pmBriefing?.tomorrowEngineerDirectives,
    pmBriefing?.tomorrowEngineerDispatches,
    scheduleSnapshotDate,
    tomorrowScheduleDate,
  ]);

  const activeEngineerDispatches =
    scheduleDay === 'tomorrow'
      ? computedTomorrowPlan.engineerDispatches
      : engineerDispatches;
  const activeEngineerDirectives =
    scheduleDay === 'tomorrow'
      ? computedTomorrowPlan.engineerDirectives
      : engineerDirectives;

  const visibleDispatches = useMemo(() => {
    if (selectedEngineer === 'ALL') return activeEngineerDispatches;
    return activeEngineerDispatches.filter((d) => d.engineer === selectedEngineer);
  }, [activeEngineerDispatches, selectedEngineer]);

  useEffect(() => {
    if (
      selectedEngineer !== 'ALL' &&
      !activeEngineerDispatches.some((d) => d.engineer === selectedEngineer)
    ) {
      setSelectedEngineer('ALL');
    }
  }, [activeEngineerDispatches, selectedEngineer]);

  const erpEngineerNames = useMemo(() => {
    const names = new Set<string>();
    for (const d of engineerDispatches) names.add(d.engineer);
    for (const p of digest?.activeProjects ?? []) {
      if (p.engineer.trim()) names.add(p.engineer.trim());
    }
    return Array.from(names).sort((a, b) => a.localeCompare(b));
  }, [digest?.activeProjects, engineerDispatches]);

  const erpProjectNames = useMemo(
    () => (digest?.activeProjects ?? []).map((p) => p.name),
    [digest?.activeProjects]
  );

  const handleAddManualPin = () => {
    const eng = pinEngineer.trim();
    const proj = pinProject.trim();
    if (!eng || !proj) {
      setErrorMessage('Enter both engineer and site to pin an appointment.');
      return;
    }
    const nextPin: ErpAppointmentPin = {
      id: `pin-manual-${Date.now()}`,
      engineer: eng,
      project: proj,
      startTime: pinStart || '10:00',
      endTime: pinEnd || '11:30',
      timeSlot: `${pinStart || '10:00'}–${pinEnd || '11:30'}`,
      reason: pinReason.trim() || 'Pinned site appointment',
      source: 'Manual',
    };
    const next = [...manualPins, nextPin].sort((a, b) => a.startTime.localeCompare(b.startTime));
    setManualPins(next);
    writeManualPinsToStorage(pinDateKey, next);
    setPinsDirty(true);
    setPinReason('');
    setShowPinForm(false);
    setErrorMessage(null);
  };

  const handleRemoveManualPin = (id: string) => {
    const next = manualPins.filter((p) => p.id !== id);
    setManualPins(next);
    writeManualPinsToStorage(pinDateKey, next);
    setPinsDirty(true);
  };

  const missingReportsCount =
    typeof metrics.missingReportsCount === 'number'
      ? metrics.missingReportsCount
      : missingReports.length;

  const lowStockItems: ErpDigestLowStockItem[] = digest?.lowStockMaterials ?? [];
  const awaitingRecords: ErpDigestRecord[] = digest?.awaitingPmRecords ?? [];
  const pendingVerifications: ErpDigestVerification[] = digest?.pendingVerifications ?? [];
  const sentBackWeekly: ErpDigestWeeklyReport[] = digest?.sentBackWeeklyReports ?? [];
  const pendingLeaves: ErpDigestLeave[] = digest?.pendingLeaves ?? [];
  const notifications: ErpDigestNotification[] = digest?.notifications ?? [];
  const recentReports: ErpDigestReport[] = digest?.reports ?? [];

  return (
    <div className="space-y-5">
      {/* Header Strip */}
      <section className="bg-[#0F172A] text-white rounded-2xl p-4 sm:p-5 space-y-4">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div className="space-y-1 min-w-0">
            <div className="flex items-center gap-2 flex-wrap">
              <h2 className="text-lg font-bold tracking-tight">
                Jadan ERP Daily Sync &amp; PM Briefing
              </h2>
              <span className="inline-flex items-center gap-1 text-[11px] font-medium text-slate-300">
                <Lock className="w-3 h-3 text-[#FB923C]" aria-hidden="true" />
                Read-Only
              </span>
            </div>
            <p className="text-xs text-slate-300 font-mono tabular-nums">
              {activeSnapshot
                ? `Snapshot ${activeSnapshot.snapshot_date} · Synced ${formatRelativeTime(activeSnapshot.created_at)}${
                    digest?.pmCrossCheck
                      ? ` · Cross-checked ${digest.pmCrossCheck.whatsappMessagesCount} WA / ${digest.pmCrossCheck.openBlockersCount} blockers / ${digest.pmCrossCheck.activeTimersCount} timers`
                      : ''
                  }`
                : 'No Jadan ERP snapshot saved yet · Automated daily sync runs at 08:15 NPT'}
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2 shrink-0">
            {history.length > 1 && (
              <select
                aria-label="Select snapshot date"
                value={activeSnapshot?.id ?? ''}
                onChange={(e) => {
                  setSelectedId(e.target.value);
                  setPickerState(null);
                  setActionErrorByFlag({});
                }}
                className="min-h-[44px] px-3 rounded-lg bg-white/10 border border-white/20 text-xs font-medium text-white focus:outline-none focus:ring-2 focus:ring-[#FB923C] cursor-pointer"
              >
                {history.map((row) => (
                  <option key={row.id} value={row.id} className="text-slate-900">
                    {row.snapshot_date} (
                    {new Date(row.created_at).toLocaleTimeString('en-GB', {
                      hour: '2-digit',
                      minute: '2-digit',
                    })}
                    )
                  </option>
                ))}
              </select>
            )}
            <button
              type="button"
              disabled={syncing || queueState.active || loading}
              onClick={() => void handleSyncNow()}
              className="min-h-[44px] px-4 rounded-lg bg-[#EA580C] hover:bg-[#C2410C] disabled:opacity-60 text-white text-xs sm:text-sm font-semibold transition-colors inline-flex items-center gap-2 cursor-pointer whitespace-nowrap"
            >
              {syncing || queueState.active ? (
                <Loader2 className="w-4 h-4 animate-spin" aria-hidden="true" />
              ) : (
                <RefreshCw className="w-4 h-4" aria-hidden="true" />
              )}
              <span>
                {queueState.stage === 'fetching'
                  ? 'Fetching ERP…'
                  : queueState.stage === 'analyzing'
                    ? `Analyzing ${queueState.completed}/${queueState.total}…`
                    : queueState.stage === 'finalizing'
                      ? 'Building Routes…'
                      : 'Sync Now'}
              </span>
            </button>
          </div>
        </div>

        {/* Live Per-Site Queue Progress Bar */}
        {(queueState.active || queueState.stage === 'stopped' || (queueState.stage === 'done' && failedQueueCount > 0)) && (
          <div className="rounded-xl bg-white/10 border border-white/15 px-3.5 py-3 space-y-2">
            <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
              <span className="font-mono tabular-nums text-white">
                {queueState.stage === 'fetching'
                  ? 'Step 1/3 · Reading Jadan ERP & last 3 DSRs per site…'
                  : queueState.stage === 'analyzing'
                    ? `Step 2/3 · Analyzing ${queueState.completed} / ${queueState.total} sites${
                        queueState.currentSite ? ` · ${queueState.currentSite}` : ''
                      }`
                    : queueState.stage === 'finalizing'
                      ? 'Step 3/3 · Building 09:00–17:00 engineer schedules…'
                      : queueState.stage === 'stopped'
                        ? `Paused at ${queueState.completed} / ${queueState.total} sites`
                        : `${failedQueueCount} site(s) need retry`}
              </span>
              <div className="flex items-center gap-2 shrink-0">
                {queueState.active && queueState.stage === 'analyzing' && (
                  <button
                    type="button"
                    onClick={handleStopQueue}
                    className="min-h-[36px] px-2.5 rounded-lg bg-white/15 hover:bg-white/25 text-white text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer"
                  >
                    <Square className="w-3 h-3" aria-hidden="true" />
                    <span>Stop</span>
                  </button>
                )}
                {!queueState.active && failedQueueCount > 0 && (
                  <button
                    type="button"
                    onClick={() => void handleRetryFailedSites()}
                    className="min-h-[36px] px-2.5 rounded-lg bg-[#EA580C] hover:bg-[#C2410C] text-white text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer"
                  >
                    <RotateCcw className="w-3 h-3" aria-hidden="true" />
                    <span>Retry Failed ({failedQueueCount})</span>
                  </button>
                )}
              </div>
            </div>
            {queueState.total > 0 && (
              <div className="h-1.5 w-full rounded-full bg-white/15 overflow-hidden">
                <div
                  className="h-full bg-[#FB923C] transition-all duration-300"
                  style={{
                    width: `${Math.min(
                      100,
                      Math.round((queueState.completed / queueState.total) * 100)
                    )}%`,
                  }}
                />
              </div>
            )}
          </div>
        )}

        {/* Status / Alert banners */}
        {errorMessage && (
          <div className="rounded-xl bg-red-500/15 border border-red-400/30 px-3.5 py-2.5 text-xs text-red-100 flex items-start gap-2">
            <AlertTriangle className="w-4 h-4 text-red-300 shrink-0 mt-0.5" aria-hidden="true" />
            <span>{errorMessage}</span>
          </div>
        )}
        {warningMessage && (
          <div className="rounded-xl bg-amber-500/15 border border-amber-400/30 px-3.5 py-2.5 text-xs text-amber-100 flex items-start gap-2">
            <AlertTriangle className="w-4 h-4 text-amber-300 shrink-0 mt-0.5" aria-hidden="true" />
            <span>{warningMessage}</span>
          </div>
        )}
        {successMessage && (
          <div className="rounded-xl bg-emerald-500/15 border border-emerald-400/30 px-3.5 py-2.5 text-xs text-emerald-100 flex items-start gap-2">
            <CheckCircle2 className="w-4 h-4 text-emerald-300 shrink-0 mt-0.5" aria-hidden="true" />
            <span>{successMessage}</span>
          </div>
        )}
      </section>

      {/* Setup guidance notices */}
      {!schemaReady && (
        <section className="bg-amber-50 border border-amber-200 rounded-2xl p-4 text-xs sm:text-sm text-amber-900 space-y-1">
          <p className="font-semibold flex items-center gap-2">
            <Database className="w-4 h-4 shrink-0" aria-hidden="true" />
            Database migration required
          </p>
          <p>
            Run <code className="font-mono bg-amber-100 px-1.5 py-0.5 rounded">supabase/migrations/erp_insights.sql</code> in Supabase SQL Editor, then tap <strong>Sync Now</strong>.
          </p>
        </section>
      )}

      {schemaReady && !erpConfigured && (
        <section className="bg-slate-100 border border-slate-300 rounded-2xl p-4 text-xs sm:text-sm text-slate-800 space-y-1">
          <p className="font-semibold">Jadan ERP credentials not configured on server</p>
          <p className="text-slate-600">
            Add <code className="font-mono bg-white px-1 py-0.5 rounded border border-slate-200">ERP_USER</code>,{' '}
            <code className="font-mono bg-white px-1 py-0.5 rounded border border-slate-200">ERP_PASS</code>, and{' '}
            <code className="font-mono bg-white px-1 py-0.5 rounded border border-slate-200">ERP_SYNC_SECRET</code>{' '}
            in your server environment variables (optionally <code className="font-mono bg-white px-1 py-0.5 rounded border border-slate-200">ERP_URL</code>).
          </p>
        </section>
      )}

      {/* Top KPI Strip (tappable hairline cards jump to matching ERP sub-tab) */}
      <section className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-2.5 sm:gap-3">
        <button
          type="button"
          onClick={() => handleSelectSubTab('schedule')}
          className="bg-white border border-slate-200 hover:border-slate-300 active:bg-slate-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#EA580C]/40 rounded-xl p-3 sm:p-3.5 space-y-1 text-left transition-colors cursor-pointer"
        >
          <div className="flex items-center justify-between text-slate-500">
            <span className="text-xs font-medium">Reports / Active</span>
            <FileText className="w-4 h-4 shrink-0" aria-hidden="true" />
          </div>
          <p className="text-2xl font-bold font-mono tabular-nums text-slate-900">
            {metrics.todayReportsCount}
            <span className="text-slate-400 font-normal text-base"> / </span>
            {metrics.activeProjects}
          </p>
        </button>

        <button
          type="button"
          onClick={() => handleSelectSubTab('sites')}
          className="bg-white border border-slate-200 hover:border-slate-300 active:bg-slate-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#EA580C]/40 rounded-xl p-3 sm:p-3.5 space-y-1 text-left transition-colors cursor-pointer"
        >
          <div className="flex items-center justify-between text-slate-500">
            <span className="text-xs font-medium">Missing DSRs</span>
            <FileWarning className="w-4 h-4 shrink-0" aria-hidden="true" />
          </div>
          <p
            className={`text-2xl font-bold font-mono tabular-nums ${
              missingReportsCount > 0 ? 'text-red-700' : 'text-emerald-700'
            }`}
          >
            {missingReportsCount}
          </p>
        </button>

        <button
          type="button"
          onClick={() => handleSelectSubTab('alerts')}
          className="bg-white border border-slate-200 hover:border-slate-300 active:bg-slate-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#EA580C]/40 rounded-xl p-3 sm:p-3.5 space-y-1 text-left transition-colors cursor-pointer"
        >
          <div className="flex items-center justify-between text-slate-500">
            <span className="text-xs font-medium">Red Flags</span>
            <AlertTriangle className="w-4 h-4 shrink-0" aria-hidden="true" />
          </div>
          <p
            className={`text-2xl font-bold font-mono tabular-nums ${
              redFlags.length > 0 ? 'text-[#EA580C]' : 'text-slate-900'
            }`}
          >
            {redFlags.length}
          </p>
        </button>

        <button
          type="button"
          onClick={() => handleSelectSubTab('more')}
          className="bg-white border border-slate-200 hover:border-slate-300 active:bg-slate-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#EA580C]/40 rounded-xl p-3 sm:p-3.5 space-y-1 text-left transition-colors cursor-pointer"
        >
          <div className="flex items-center justify-between text-slate-500">
            <span className="text-xs font-medium">Awaiting PM</span>
            <ClipboardCheck className="w-4 h-4 shrink-0" aria-hidden="true" />
          </div>
          <p
            className={`text-2xl font-bold font-mono tabular-nums ${
              metrics.awaitingPmCount > 0 ? 'text-[#EA580C]' : 'text-slate-900'
            }`}
          >
            {metrics.awaitingPmCount}
          </p>
        </button>

        <button
          type="button"
          onClick={() => handleSelectSubTab('alerts')}
          className="bg-white border border-slate-200 hover:border-slate-300 active:bg-slate-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#EA580C]/40 rounded-xl p-3 sm:p-3.5 space-y-1 text-left transition-colors cursor-pointer"
        >
          <div className="flex items-center justify-between text-slate-500">
            <span className="text-xs font-medium">Low Stock</span>
            <PackageX className="w-4 h-4 shrink-0" aria-hidden="true" />
          </div>
          <p
            className={`text-2xl font-bold font-mono tabular-nums ${
              metrics.lowStockCount > 0 ? 'text-red-700' : 'text-slate-900'
            }`}
          >
            {metrics.lowStockCount}
          </p>
        </button>

        <button
          type="button"
          onClick={() => handleSelectSubTab('more')}
          className="bg-white border border-slate-200 hover:border-slate-300 active:bg-slate-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#EA580C]/40 rounded-xl p-3 sm:p-3.5 space-y-1 text-left transition-colors cursor-pointer"
        >
          <div className="flex items-center justify-between text-slate-500">
            <span className="text-xs font-medium">Transfers / Verify</span>
            <ArrowLeftRight className="w-4 h-4 shrink-0" aria-hidden="true" />
          </div>
          <p className="text-2xl font-bold font-mono tabular-nums text-slate-900">
            {metrics.transfersWaiting}
            <span className="text-slate-400 font-normal text-base"> / </span>
            {metrics.pendingVerificationsCount}
          </p>
        </button>
      </section>

      {loading ? (
        <div className="bg-white border border-slate-200 rounded-2xl p-8 text-center text-sm text-slate-600 inline-flex items-center justify-center gap-2 w-full">
          <Loader2 className="w-4 h-4 animate-spin text-slate-400" aria-hidden="true" />
          <span>Loading latest ERP insights…</span>
        </div>
      ) : !activeSnapshot ? (
        <div className="bg-white border border-slate-200 rounded-2xl p-8 text-center space-y-3">
          <Database className="w-8 h-8 text-slate-300 mx-auto" aria-hidden="true" />
          <div className="space-y-1">
            <p className="text-sm font-semibold text-slate-900">
              No ERP snapshot recorded yet
            </p>
            <p className="text-xs text-slate-500 max-w-md mx-auto">
              Tap <strong>Sync Now</strong> to read Jadan Software reports (7-day window), cross-check PM Command WhatsApp, blockers &amp; curing timers, and generate your daily briefing.
            </p>
          </div>
        </div>
      ) : (
        <>
          {/* Sticky Horizontal ERP Sub-Navigation (Alerts / Schedule / Sites / More) */}
          <nav
            aria-label="ERP sections"
            className="sticky top-14 z-20 -mx-4 px-4 lg:-mx-6 lg:px-6 bg-[#F4F6F8]/95 backdrop-blur-sm border-b border-slate-200"
          >
            <div role="tablist" className="grid grid-cols-4 sm:flex sm:items-center sm:gap-2 overflow-x-auto">
              {(
                [
                  {
                    id: 'alerts' as const,
                    label: 'Alerts',
                    count: missingReportsCount + redFlags.length + metrics.lowStockCount,
                    tone:
                      missingReportsCount + redFlags.length + metrics.lowStockCount > 0
                        ? 'text-[#C2410C] font-semibold'
                        : 'text-slate-500',
                  },
                  {
                    id: 'schedule' as const,
                    label: 'Schedule',
                    count: engineerDispatches.reduce((sum, d) => sum + d.slots.length, 0),
                    tone: 'text-slate-500',
                  },
                  {
                    id: 'sites' as const,
                    label: 'Sites',
                    count:
                      missingReportsCount > 0
                        ? `${missingReportsCount}/${sitePlans.length || metrics.activeProjects}`
                        : sitePlans.length || metrics.activeProjects,
                    tone: missingReportsCount > 0 ? 'text-red-700 font-semibold' : 'text-slate-500',
                  },
                  {
                    id: 'more' as const,
                    label: 'More',
                    count:
                      metrics.awaitingPmCount +
                      metrics.transfersWaiting +
                      metrics.pendingVerificationsCount,
                    tone: 'text-slate-500',
                  },
                ] as const
              ).map((tab) => {
                const isActive = erpSubTab === tab.id;
                return (
                  <button
                    key={tab.id}
                    type="button"
                    role="tab"
                    aria-selected={isActive}
                    onClick={() => handleSelectSubTab(tab.id)}
                    className={`min-h-[44px] px-2 sm:px-4 border-b-2 inline-flex items-center justify-center gap-1.5 text-sm whitespace-nowrap shrink-0 transition-colors cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-[#EA580C]/40 ${
                      isActive
                        ? 'border-[#EA580C] text-slate-900 font-semibold'
                        : 'border-transparent text-slate-500 hover:text-slate-800 font-medium'
                    }`}
                  >
                    <span>{tab.label}</span>
                    <span className={`font-mono text-[11px] tabular-nums ${isActive ? 'text-slate-600' : tab.tone}`}>
                      {tab.count}
                    </span>
                  </button>
                );
              })}
            </div>
          </nav>

          {/* Stale-parser snapshot prompt banner */}
          {(reportDiagnostics?.parserVersion ?? 1) < ERP_PARSER_VERSION && (
            <section
              role="status"
              className="bg-amber-50 border border-amber-200 rounded-xl px-4 py-3 flex flex-col sm:flex-row sm:items-center justify-between gap-2.5 text-xs text-amber-950"
            >
              <p className="leading-relaxed">
                <span className="font-semibold">Updated ERP sync available.</span>{' '}
                This saved snapshot was parsed before ERP project phases, workspace documents, schedule/obligations metadata, and issues/completion records. Re-sync to refresh.
              </p>
              <button
                type="button"
                disabled={syncing || queueState.active}
                onClick={() => void handleSyncNow()}
                className="min-h-[38px] px-3.5 rounded-lg bg-[#0F172A] hover:bg-slate-800 text-white font-semibold whitespace-nowrap shrink-0 inline-flex items-center justify-center gap-1.5 cursor-pointer disabled:opacity-50"
              >
                {syncing ? (
                  <Loader2 className="w-3.5 h-3.5 animate-spin" aria-hidden="true" />
                ) : (
                  <RotateCcw className="w-3.5 h-3.5" aria-hidden="true" />
                )}
                <span>Re-sync Now</span>
              </button>
            </section>
          )}

          {/* Compact Collapsible Sync Diagnostics (zero secrets) */}
          {erpSubTab === 'more' && reportDiagnostics && (
            <section className="bg-white border border-slate-200 rounded-xl overflow-hidden">
              <button
                type="button"
                onClick={() => setShowDiagnostics((v) => !v)}
                aria-expanded={showDiagnostics}
                className="w-full min-h-[44px] px-4 py-2.5 flex items-center justify-between gap-3 text-left hover:bg-slate-50 transition-colors cursor-pointer"
              >
                <span className="text-xs text-slate-600 font-mono tabular-nums truncate">
                  <span className="font-semibold text-slate-900 font-sans">Sync Diagnostics</span>
                  {' · '}
                  Source: {reportDiagnostics.reportSource}
                  {' · '}
                  {reportDiagnostics.reportsMatchedToday} today / {reportDiagnostics.totalRawReports} raw
                  {reportDiagnostics.unmatchedReportCount > 0 ? (
                    <span className="text-[#C2410C] font-semibold">
                      {' · '}
                      {reportDiagnostics.unmatchedReportCount} unmatched
                    </span>
                  ) : null}
                  {reportDiagnostics.latestReportDateSeen
                    ? ` · Latest: ${reportDiagnostics.latestReportDateSeen}`
                    : ''}
                </span>
                {showDiagnostics ? (
                  <ChevronUp className="w-4 h-4 text-slate-400 shrink-0" aria-hidden="true" />
                ) : (
                  <ChevronDown className="w-4 h-4 text-slate-400 shrink-0" aria-hidden="true" />
                )}
              </button>
              {showDiagnostics && (
                <div className="border-t border-slate-200 px-4 py-3 bg-slate-50/50 text-xs space-y-2">
                  <p className="text-slate-700 font-mono tabular-nums">
                    <span className="font-sans font-semibold text-slate-900">Status breakdown:</span>{' '}
                    {Object.keys(reportDiagnostics.statusCounts).length > 0
                      ? Object.entries(reportDiagnostics.statusCounts)
                          .map(([k, v]) => `${k}: ${v}`)
                          .join(' · ')
                      : 'No reports detected'}
                  </p>
                  {reportDiagnostics.unmatchedProjectLabels.length > 0 && (
                    <p className="text-[#C2410C]">
                      <span className="font-semibold">Unmatched project labels:</span>{' '}
                      {reportDiagnostics.unmatchedProjectLabels.join(', ')}
                    </p>
                  )}
                  {reportDiagnostics.detectedNextDayPlanKeys &&
                    reportDiagnostics.detectedNextDayPlanKeys.length > 0 && (
                      <p className="text-slate-700 font-mono text-[11px] break-words">
                        <span className="font-sans font-semibold text-slate-900">Next-day plan keys:</span>{' '}
                        {reportDiagnostics.detectedNextDayPlanKeys.join(', ')}
                      </p>
                    )}
                  {reportDiagnostics.bsDatesConvertedOrSkipped ? (
                    <p className="text-amber-800 font-mono text-[11px]">
                      <span className="font-sans font-semibold">BS dates resolved to AD/submittedAt:</span>{' '}
                      {reportDiagnostics.bsDatesConvertedOrSkipped}
                    </p>
                  ) : null}
                  {reportDiagnostics.sampleReportKeys.length > 0 && (
                    <p className="text-slate-500 font-mono text-[11px] break-words">
                      <span className="font-sans font-semibold text-slate-700">Report fields:</span>{' '}
                      {reportDiagnostics.sampleReportKeys.join(', ')}
                    </p>
                  )}
                  {reportDiagnostics.stateTopLevelKeys.length > 0 && (
                    <p className="text-slate-500 font-mono text-[11px] break-words">
                      <span className="font-sans font-semibold text-slate-700">/api/state keys:</span>{' '}
                      {reportDiagnostics.stateTopLevelKeys.join(', ')}
                    </p>
                  )}
                </div>
              )}
            </section>
          )}

          {/* PM-FIRST: Today / Tomorrow Engineer Dispatch Schedule (09:00–17:00, location-clustered) */}
          {erpSubTab === 'schedule' && (
          <section className="space-y-3">
            <div className="bg-white border border-slate-200 rounded-2xl p-4 sm:p-5 space-y-4">
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 border-b border-slate-100 pb-3">
                <div className="space-y-0.5 min-w-0">
                  <h3 className="text-base font-bold text-slate-900 flex items-center gap-2">
                    <Clock className="w-4 h-4 text-[#EA580C] shrink-0" aria-hidden="true" />
                    <span>
                      {scheduleDay === 'tomorrow'
                        ? "Tomorrow's Engineer Dispatch Schedule"
                        : "Today's Engineer Dispatch Schedule"}
                    </span>
                  </h3>
                  <p className="text-xs text-slate-500 font-mono tabular-nums">
                    {scheduleDay === 'tomorrow' ? tomorrowScheduleDate : scheduleSnapshotDate} · 09:00–17:00 NPT ·{' '}
                    {activeEngineerDispatches.length} engineer
                    {activeEngineerDispatches.length === 1 ? '' : 's'} · {metrics.activeProjects} active sites
                  </p>
                </div>

                <div className="flex flex-wrap items-center gap-2 shrink-0">
                  <div
                    role="group"
                    aria-label="Schedule day"
                    className="inline-flex items-center p-1 bg-slate-100 rounded-lg"
                  >
                    <button
                      type="button"
                      aria-pressed={scheduleDay === 'today'}
                      onClick={() => setScheduleDay('today')}
                      className={`min-h-[36px] px-3 py-1 text-xs font-semibold rounded-md transition-colors cursor-pointer whitespace-nowrap ${
                        scheduleDay === 'today'
                          ? 'bg-white text-slate-900 shadow-sm'
                          : 'text-slate-600 hover:text-slate-900'
                      }`}
                    >
                      Today
                    </button>
                    <button
                      type="button"
                      aria-pressed={scheduleDay === 'tomorrow'}
                      onClick={() => setScheduleDay('tomorrow')}
                      className={`min-h-[36px] px-3 py-1 text-xs font-semibold rounded-md transition-colors cursor-pointer whitespace-nowrap ${
                        scheduleDay === 'tomorrow'
                          ? 'bg-white text-slate-900 shadow-sm'
                          : 'text-slate-600 hover:text-slate-900'
                      }`}
                    >
                      Tomorrow
                    </button>
                  </div>

                  {scheduleDay === 'today' && (
                    <>
                      <button
                        type="button"
                        onClick={() => {
                          if (!pinEngineer && erpEngineerNames[0]) setPinEngineer(erpEngineerNames[0]);
                          if (!pinProject && erpProjectNames[0]) setPinProject(erpProjectNames[0]);
                          setShowPinForm((v) => !v);
                        }}
                        className="min-h-[44px] sm:min-h-[36px] px-3 rounded-lg border border-slate-200 bg-white hover:bg-slate-50 text-xs font-semibold text-slate-700 inline-flex items-center gap-1.5 cursor-pointer whitespace-nowrap"
                      >
                        <Plus className="w-3.5 h-3.5" aria-hidden="true" />
                        <span>Pin Appointment</span>
                      </button>
                      <button
                        type="button"
                        disabled={finalizing || queueState.active}
                        onClick={() => void handleRebuildScheduleOnly()}
                        className={`min-h-[44px] sm:min-h-[36px] px-3 rounded-lg text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer whitespace-nowrap disabled:opacity-60 ${
                          pinsDirty
                            ? 'bg-[#EA580C] hover:bg-[#C2410C] text-white'
                            : 'border border-slate-200 bg-white hover:bg-slate-50 text-slate-700'
                        }`}
                      >
                        {finalizing ? (
                          <Loader2 className="w-3.5 h-3.5 animate-spin" aria-hidden="true" />
                        ) : (
                          <RefreshCw className="w-3.5 h-3.5" aria-hidden="true" />
                        )}
                        <span>{pinsDirty ? 'Re-route Schedule' : 'Rebuild Schedule'}</span>
                      </button>
                    </>
                  )}
                </div>
              </div>

              {scheduleDay === 'tomorrow' && (
                <p className="text-xs text-slate-600 bg-slate-50 border border-slate-200/80 rounded-lg px-3 py-2 leading-relaxed">
                  Auto-planned from ERP DSR tomorrow plans, recent concrete pours, material requirements, open blockers, and pending DSR follow-ups. Fixed pins apply to <strong>Today</strong> only.
                </p>
              )}

              {/* Inline Manual Pin Form (Today only) */}
              {scheduleDay === 'today' && showPinForm && (
                <div className="border-b border-slate-100 pb-4 grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-6 gap-2.5 items-end">
                  <label className="space-y-1 text-xs text-slate-600">
                    <span className="font-semibold text-slate-800">Engineer</span>
                    <input
                      list="erp-engineer-list"
                      value={pinEngineer}
                      onChange={(e) => setPinEngineer(e.target.value)}
                      placeholder="e.g. Prabin R."
                      className="w-full min-h-[44px] sm:min-h-[38px] px-2.5 rounded-lg border border-slate-300 bg-white text-xs text-slate-900"
                    />
                    <datalist id="erp-engineer-list">
                      {erpEngineerNames.map((n) => (
                        <option key={n} value={n} />
                      ))}
                    </datalist>
                  </label>

                  <label className="space-y-1 text-xs text-slate-600">
                    <span className="font-semibold text-slate-800">Site</span>
                    <input
                      list="erp-project-list"
                      value={pinProject}
                      onChange={(e) => setPinProject(e.target.value)}
                      placeholder="e.g. Kaushaltar"
                      className="w-full min-h-[44px] sm:min-h-[38px] px-2.5 rounded-lg border border-slate-300 bg-white text-xs text-slate-900"
                    />
                    <datalist id="erp-project-list">
                      {erpProjectNames.map((n) => (
                        <option key={n} value={n} />
                      ))}
                    </datalist>
                  </label>

                  <label className="space-y-1 text-xs text-slate-600">
                    <span className="font-semibold text-slate-800">Start</span>
                    <input
                      type="time"
                      value={pinStart}
                      onChange={(e) => setPinStart(e.target.value)}
                      className="w-full min-h-[44px] sm:min-h-[38px] px-2.5 rounded-lg border border-slate-300 bg-white text-xs font-mono text-slate-900"
                    />
                  </label>

                  <label className="space-y-1 text-xs text-slate-600">
                    <span className="font-semibold text-slate-800">End</span>
                    <input
                      type="time"
                      value={pinEnd}
                      onChange={(e) => setPinEnd(e.target.value)}
                      className="w-full min-h-[44px] sm:min-h-[38px] px-2.5 rounded-lg border border-slate-300 bg-white text-xs font-mono text-slate-900"
                    />
                  </label>

                  <label className="space-y-1 text-xs text-slate-600">
                    <span className="font-semibold text-slate-800">Reason</span>
                    <input
                      value={pinReason}
                      onChange={(e) => setPinReason(e.target.value)}
                      placeholder="Client visit / dhalan"
                      className="w-full min-h-[44px] sm:min-h-[38px] px-2.5 rounded-lg border border-slate-300 bg-white text-xs text-slate-900"
                    />
                  </label>

                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      onClick={handleAddManualPin}
                      className="flex-1 min-h-[44px] sm:min-h-[38px] px-3 rounded-lg bg-[#0F172A] hover:bg-slate-800 text-white text-xs font-semibold cursor-pointer whitespace-nowrap"
                    >
                      Save Pin
                    </button>
                    <button
                      type="button"
                      onClick={() => setShowPinForm(false)}
                      className="min-h-[44px] sm:min-h-[38px] px-2.5 rounded-lg border border-slate-200 text-xs text-slate-600 cursor-pointer"
                    >
                      Cancel
                    </button>
                  </div>
                </div>
              )}

              {/* Active Fixed Appointments (Auto + Manual, Today only) */}
              {scheduleDay === 'today' && combinedPins.length > 0 && (
                <div className="space-y-1.5 border-b border-slate-100 pb-3">
                  <p className="text-[11px] font-bold uppercase tracking-wide text-slate-500">
                    Fixed Appointments ({combinedPins.length})
                  </p>
                  <ul className="divide-y divide-slate-100">
                    {combinedPins.map((pin) => (
                      <li
                        key={pin.id}
                        className="py-1.5 flex items-center justify-between gap-2 text-xs"
                      >
                        <p className="text-slate-700 min-w-0">
                          <span className="font-mono tabular-nums font-bold text-slate-900">
                            {pin.startTime}–{pin.endTime}
                          </span>
                          {' · '}
                          <span className="font-semibold text-slate-900">{pin.engineer}</span>
                          {' · '}
                          <span>{pin.project}</span>
                          {' · '}
                          <span className="text-slate-600">{pin.reason}</span>
                          {' · '}
                          <span className="font-mono text-[11px] text-[#C2410C]">{pin.source}</span>
                        </p>
                        {pin.source === 'Manual' && (
                          <button
                            type="button"
                            onClick={() => handleRemoveManualPin(pin.id)}
                            aria-label={`Remove pin for ${pin.project}`}
                            className="min-h-[36px] min-w-[36px] inline-flex items-center justify-center rounded-lg text-slate-400 hover:text-red-700 hover:bg-red-50 cursor-pointer shrink-0"
                          >
                            <Trash2 className="w-3.5 h-3.5" aria-hidden="true" />
                          </button>
                        )}
                      </li>
                    ))}
                  </ul>
                </div>
              )}

              {/* Engineer Filter Controls */}
              {activeEngineerDispatches.length > 1 && (
                <div className="flex flex-wrap items-center gap-1 p-1 bg-slate-100 rounded-lg w-fit max-w-full overflow-x-auto">
                  <button
                    type="button"
                    onClick={() => setSelectedEngineer('ALL')}
                    className={`min-h-[36px] px-3 py-1.5 text-xs font-semibold rounded-md transition-colors cursor-pointer whitespace-nowrap shrink-0 ${
                      selectedEngineer === 'ALL'
                        ? 'bg-white text-slate-900 shadow-sm'
                        : 'text-slate-600 hover:text-slate-900'
                    }`}
                  >
                    All ({activeEngineerDispatches.length})
                  </button>
                  {activeEngineerDispatches.map((d) => (
                    <button
                      key={d.engineer}
                      type="button"
                      onClick={() => setSelectedEngineer(d.engineer)}
                      className={`min-h-[36px] px-3 py-1.5 text-xs font-semibold rounded-md transition-colors cursor-pointer whitespace-nowrap shrink-0 ${
                        selectedEngineer === d.engineer
                          ? 'bg-white text-slate-900 shadow-sm'
                          : 'text-slate-600 hover:text-slate-900'
                      }`}
                    >
                      {d.engineer}
                    </button>
                  ))}
                </div>
              )}

              {activeEngineerDispatches.length === 0 && (
                <p className="text-xs text-slate-500">
                  Tap <strong>Sync Now</strong> to generate 09:00–17:00 engineer visit routes across all active ERP sites.
                </p>
              )}
            </div>

            {/* 1-col mobile, 2-col desktop Engineer Dispatch Cards */}
            {visibleDispatches.length > 0 && (
              <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
                {visibleDispatches.map((disp) => {
                  const copyId = `dispatch-${scheduleDay}-${disp.engineer}`;
                  const isCopied = copiedKey === copyId;
                  return (
                    <article
                      key={`${scheduleDay}-${disp.engineer}`}
                      className="bg-white border border-slate-200 rounded-2xl p-4 sm:p-5 flex flex-col justify-between gap-4"
                    >
                      <div className="space-y-3">
                        <div className="flex items-start justify-between gap-3 border-b border-slate-100 pb-3">
                          <div className="min-w-0 space-y-0.5">
                            <h4 className="text-base font-bold text-slate-900">{disp.engineer}</h4>
                            <p className="text-xs text-slate-500 leading-snug">
                              {disp.locationClusters.length > 0
                                ? disp.locationClusters.join(' · ')
                                : 'All assigned areas'}
                              {' · '}
                              <span className="font-mono tabular-nums">
                                {disp.slots.length} visit{disp.slots.length === 1 ? '' : 's'}
                              </span>
                              {disp.pinnedCount > 0 ? ` · ${disp.pinnedCount} pinned` : ''}
                            </p>
                          </div>
                          {disp.missingReports.length > 0 && (
                            <span className="text-xs font-semibold text-red-700 font-mono tabular-nums shrink-0">
                              {disp.missingReports.length} missing DSR
                            </span>
                          )}
                        </div>

                        <ul className="divide-y divide-slate-100">
                          {disp.slots.map((slot) => {
                            const slotNormKey = normSiteKey(slot.project);
                            const slotAnalysis = siteAnalysisByNorm.get(slotNormKey);
                            const slotLatestDsr = siteHistoryByNorm.get(slotNormKey)?.[0];
                            const isReanalyzing = Boolean(reanalyzingSite[slot.project]);
                            const slotPriority =
                              scheduleDay === 'tomorrow'
                                ? slot.priorityTag
                                : (slotAnalysis?.priorityTag ?? slot.priorityTag);
                            return (
                              <li key={slot.id} className="py-3 first:pt-0 last:pb-0 space-y-1.5">
                                <div className="flex flex-wrap items-baseline justify-between gap-x-2 gap-y-0.5">
                                  <p className="text-xs text-slate-600">
                                    <span className="font-mono tabular-nums font-bold text-slate-900">
                                      {slot.startTime}–{slot.endTime}
                                    </span>
                                    {' · '}
                                    <span
                                      className={`font-bold uppercase tracking-wide ${dispatchPriorityTextClass(
                                        slotPriority
                                      )}`}
                                    >
                                      {slotPriority}
                                    </span>
                                    {slot.isPinned && slot.pinSource ? (
                                      <span className="text-slate-500"> ({slot.pinSource})</span>
                                    ) : null}
                                  </p>
                                  <div className="flex items-center gap-2 shrink-0">
                                    {(slotAnalysis?.matchedSopCodes ?? slot.sopCodes).length > 0 && (
                                      <span className="font-mono text-[11px] font-semibold text-[#C2410C]">
                                        {(slotAnalysis?.matchedSopCodes ?? slot.sopCodes).join(' · ')}
                                      </span>
                                    )}
                                    <button
                                      type="button"
                                      disabled={isReanalyzing || queueState.active}
                                      onClick={() => void handleReanalyzeSite(slot.project)}
                                      aria-label={`Re-analyze ${slot.project}`}
                                      title={`Re-analyze ${slot.project}`}
                                      className="min-h-[32px] px-1.5 rounded text-[11px] font-medium text-slate-500 hover:text-slate-900 hover:bg-slate-100 inline-flex items-center gap-1 cursor-pointer disabled:opacity-50"
                                    >
                                      {isReanalyzing ? (
                                        <Loader2 className="w-3 h-3 animate-spin" aria-hidden="true" />
                                      ) : (
                                        <RotateCcw className="w-3 h-3" aria-hidden="true" />
                                      )}
                                      <span className="hidden sm:inline">Re-analyze</span>
                                    </button>
                                  </div>
                                </div>

                                <p className="text-sm font-semibold text-slate-900 leading-snug flex flex-wrap items-center gap-x-1.5">
                                  <span>{slot.project}</span>
                                  {slot.location && (
                                    <span className="inline-flex items-center gap-0.5 text-xs font-normal text-slate-500">
                                      <MapPin className="w-3 h-3 shrink-0" aria-hidden="true" />
                                      {slot.location}
                                    </span>
                                  )}
                                </p>

                                {slot.isTodayDsrMissing && (
                                  <p className="text-[11px] text-amber-800 font-medium">
                                    {slot.sourceReportDate
                                      ? `Shifted from ${slot.sourceReportDate} DSR (${slot.daysSinceLastReport ?? '?'}d ago) · Today's DSR missing`
                                      : "No ERP report yet · Submit today's DSR"}
                                  </p>
                                )}

                                {slotLatestDsr?.workPlanTomorrow && slotLatestDsr.workPlanTomorrow.length > 0 && (
                                  <div className="space-y-1">
                                    <p className="text-[10px] font-bold uppercase tracking-wide text-[#C2410C]">
                                      {scheduleDay === 'tomorrow'
                                        ? "Tomorrow's Plan (From ERP DSR)"
                                        : slot.isTodayDsrMissing
                                          ? 'Active Today (From Next-Day Plan)'
                                          : 'Next-Day Plan Queued'}
                                    </p>
                                    <ul className="list-disc pl-4 space-y-0.5 text-[11px] text-slate-800 leading-relaxed">
                                      {slotLatestDsr.workPlanTomorrow.map((item, idx) => (
                                        <li key={idx}>{item}</li>
                                      ))}
                                    </ul>
                                  </div>
                                )}

                                <p className="text-xs text-slate-800 font-medium leading-relaxed">
                                  {scheduleDay === 'tomorrow'
                                    ? slot.visitReason
                                    : slotAnalysis?.headline || slot.visitReason}
                                </p>

                                {slotAnalysis?.shiftedInterpretation && (
                                  <p className="text-[11px] text-slate-600 leading-relaxed">
                                    {slotAnalysis.shiftedInterpretation}
                                  </p>
                                )}

                                {slotAnalysis?.concreteDetected.detected && (
                                  <p className="text-[11px] text-[#C2410C] font-semibold leading-relaxed">
                                    Concrete: {slotAnalysis.concreteDetected.elementLabel || 'Pour detected'}
                                    {slotAnalysis.concreteDetected.estimatedCastDate
                                      ? ` (est. ${slotAnalysis.concreteDetected.estimatedCastDate})`
                                      : ''}
                                    {slotAnalysis.concreteDetected.summary ? (
                                      <span className="font-normal text-slate-700">
                                        {` — ${slotAnalysis.concreteDetected.summary}`}
                                      </span>
                                    ) : null}
                                  </p>
                                )}

                                {slotAnalysis && slotAnalysis.materialCheck.status !== 'Unknown' && (
                                  <p className="text-[11px] text-slate-600 leading-relaxed">
                                    <span
                                      className={`font-bold uppercase tracking-wide ${stockStatusTextClass(
                                        slotAnalysis.materialCheck.status
                                      )}`}
                                    >
                                      Stock {slotAnalysis.materialCheck.status}
                                    </span>
                                    {' · '}
                                    {slotAnalysis.materialCheck.summary}
                                  </p>
                                )}

                                {scheduleDay === 'today' && slotAnalysis ? (
                                  <ul className="space-y-1 text-xs text-slate-600 leading-relaxed pl-1">
                                    {slotAnalysis.checklist.map((item, idx) => (
                                      <li key={idx}>
                                        <span
                                          className={`font-mono text-[10px] font-bold uppercase mr-1.5 ${
                                            item.source === 'SOP'
                                              ? 'text-[#C2410C]'
                                              : 'text-slate-500'
                                          }`}
                                        >
                                          {item.source === 'SOP'
                                            ? item.sopCode
                                              ? `SOP ${item.sopCode}`
                                              : 'SOP'
                                            : 'AI Advice'}
                                        </span>
                                        {item.text}
                                      </li>
                                    ))}
                                  </ul>
                                ) : (
                                  (() => {
                                    const normReason = slot.visitReason.trim().toLowerCase();
                                    const displayDuties =
                                      scheduleDay === 'tomorrow'
                                        ? slot.dutyChecklist.filter(
                                            (d) => d.trim().toLowerCase() !== normReason
                                          )
                                        : slot.dutyChecklist;
                                    return displayDuties.length > 0 ? (
                                      <ul className="list-disc pl-4 space-y-0.5 text-xs text-slate-600 leading-relaxed">
                                        {displayDuties.map((duty, idx) => (
                                          <li key={idx}>{duty}</li>
                                        ))}
                                      </ul>
                                    ) : null;
                                  })()
                                )}

                                {scheduleDay === 'today' && slotAnalysis?.engineerDirective && (
                                  <p className="text-[11px] text-slate-700 leading-relaxed">
                                    <span className="font-semibold text-slate-900">Directive:</span>{' '}
                                    {slotAnalysis.engineerDirective}
                                  </p>
                                )}

                                {scheduleDay === 'today' && slotAnalysis && slotAnalysis.watchOuts.length > 0 && (
                                  <ul className="space-y-0.5 text-[11px] text-slate-600 leading-relaxed pl-1 border-l-2 border-amber-300">
                                    {slotAnalysis.watchOuts.map((w, idx) => (
                                      <li key={idx} className="pl-2">
                                        <span
                                          className={`font-mono text-[10px] font-bold uppercase mr-1.5 ${
                                            w.source === 'SOP' ? 'text-[#C2410C]' : 'text-amber-800'
                                          }`}
                                        >
                                          {w.source}
                                        </span>
                                        {w.text}
                                      </li>
                                    ))}
                                  </ul>
                                )}

                                {(scheduleDay === 'tomorrow' || !slotAnalysis) && slot.considerations.length > 0 && (
                                  <p className="text-[11px] text-slate-500 leading-relaxed">
                                    <span className="font-semibold text-slate-700">Consider:</span>{' '}
                                    {slot.considerations.join(' · ')}
                                  </p>
                                )}
                              </li>
                            );
                          })}
                        </ul>
                      </div>

                      {disp.whatsappSchedule && (
                        <div className="border-t border-slate-200 pt-3.5 space-y-2">
                          <div className="flex items-center justify-between gap-2">
                            <span className="text-[11px] font-bold uppercase tracking-wide text-slate-500 inline-flex items-center gap-1.5">
                              <MessageSquare className="w-3.5 h-3.5" aria-hidden="true" />
                              WhatsApp Schedule
                            </span>
                            <button
                              type="button"
                              onClick={() => void handleCopyText(copyId, disp.whatsappSchedule)}
                              className={`min-h-[44px] sm:min-h-[36px] px-3 rounded-lg border text-xs font-semibold inline-flex items-center gap-1.5 transition-colors cursor-pointer whitespace-nowrap ${
                                isCopied
                                  ? 'bg-emerald-50 border-emerald-200 text-emerald-700'
                                  : 'bg-[#0F172A] border-[#0F172A] text-white hover:bg-slate-800'
                              }`}
                            >
                              {isCopied ? (
                                <Check className="w-3.5 h-3.5" aria-hidden="true" />
                              ) : (
                                <ClipboardCopy className="w-3.5 h-3.5" aria-hidden="true" />
                              )}
                              <span>{isCopied ? 'Copied' : 'Copy Schedule'}</span>
                            </button>
                          </div>
                          <pre className="text-xs text-slate-700 whitespace-pre-wrap font-sans leading-relaxed bg-slate-50/70 rounded-lg p-3">
                            {disp.whatsappSchedule}
                          </pre>
                        </div>
                      )}
                    </article>
                  );
                })}
              </div>
            )}
          </section>
          )}

          {/* Missing Today's Reports (deterministic — shown up front on Alerts and on Sites) */}
          {(erpSubTab === 'alerts' || erpSubTab === 'sites') && missingReports.length > 0 && (
            <section className="bg-white border border-slate-200 rounded-2xl p-4 sm:p-5 space-y-3">
              <div className="flex items-center justify-between gap-2 border-b border-slate-100 pb-3">
                <h3 className="text-base font-bold text-slate-900 flex items-center gap-2">
                  <FileWarning className="w-4 h-4 text-red-700 shrink-0" aria-hidden="true" />
                  <span>Missing Today&apos;s Daily Reports</span>
                </h3>
                <span className="text-xs font-mono tabular-nums text-red-700 font-semibold">
                  {missingReports.length} missing
                </span>
              </div>

              <ul className="divide-y divide-slate-100">
                {missingReports.map((miss) => (
                  <li
                    key={`${miss.code}-${miss.project}`}
                    className="py-2.5 flex flex-col sm:flex-row sm:items-center justify-between gap-1 text-sm"
                  >
                    <div className="min-w-0">
                      <span className="font-semibold text-slate-900">{miss.project}</span>
                      <span className="text-xs text-slate-500 ml-2">
                        {[miss.code, miss.engineer || 'Unassigned'].filter(Boolean).join(' · ')}
                      </span>
                    </div>
                    <span className="text-xs font-mono tabular-nums text-slate-600 shrink-0">
                      {miss.lastReportDate
                        ? `Last: ${miss.lastReportDate} (${miss.daysSinceLastReport ?? '?'}d ago)`
                        : 'No report in history'}
                    </span>
                  </li>
                ))}
              </ul>
            </section>
          )}

          {/* Inferred Red Flags & PM Cross-Check (1-tap actions) */}
          {erpSubTab === 'alerts' && (redFlags.length > 0 || crossCheckFindings.length > 0) && (
            <section className="bg-white border border-slate-200 rounded-2xl p-4 sm:p-5 space-y-4">
              <div className="flex items-center justify-between gap-2 border-b border-slate-100 pb-3">
                <h3 className="text-base font-bold text-slate-900 flex items-center gap-2">
                  <AlertTriangle className="w-4 h-4 text-[#EA580C] shrink-0" aria-hidden="true" />
                  <span>Inferred Red Flags &amp; Cross-Check</span>
                </h3>
                <span className="text-xs font-mono tabular-nums text-slate-500">
                  {redFlags.length} flagged
                  {crossCheckFindings.length > 0 ? ` · ${crossCheckFindings.length} cross-check` : ''}
                </span>
              </div>

              {redFlags.length > 0 && (
                <ul className="divide-y divide-slate-100">
                  {redFlags.map((flag) => {
                    const matchedSiteId = resolveFlagSiteId(flag);
                    const matchedSite = matchedSiteId ? siteById.get(matchedSiteId) : undefined;
                    const blockerKey = `${activeSnapshot.id}:${flag.id}:blocker`;
                    const timerKey = `${activeSnapshot.id}:${flag.id}:timer`;
                    const noteKey = `${activeSnapshot.id}:${flag.id}:note`;
                    const showPicker = pickerState?.flagId === flag.id;

                    return (
                      <li key={flag.id} className="py-3.5 first:pt-0 last:pb-0 space-y-2">
                        <div className="space-y-1">
                          <p className="text-xs font-medium text-slate-500">
                            <span className={`font-bold uppercase tracking-wide ${severityTextClass(flag.severity)}`}>
                              {flag.severity}
                            </span>
                            {' · '}
                            <span>{flag.category}</span>
                            {' · '}
                            <span className="text-slate-700 font-semibold">{flag.project}</span>
                            {flag.engineer ? ` · ${flag.engineer}` : ''}
                            {matchedSite ? ` · Linked: ${matchedSite.name}` : ''}
                          </p>
                          <p className="text-sm font-semibold text-slate-900 leading-snug">
                            {flag.title}
                          </p>
                          {flag.evidence && (
                            <p className="text-xs text-slate-600 leading-relaxed">
                              <span className="font-semibold text-slate-700">Evidence:</span> {flag.evidence}
                            </p>
                          )}
                          {flag.assumption && (
                            <p className="text-xs text-slate-600 leading-relaxed">
                              <span className="font-semibold text-slate-700">Watch / Risk:</span> {flag.assumption}
                            </p>
                          )}
                        </div>

                        {onApplyActions && (
                          <div className="flex flex-wrap items-center gap-2 pt-0.5">
                            <button
                              type="button"
                              disabled={pendingActionKey === blockerKey || addedKeys[blockerKey]}
                              onClick={() => void executeFlagConversion(flag, 'blocker')}
                              className={`min-h-[44px] sm:min-h-[36px] px-3 rounded-lg border text-xs font-semibold inline-flex items-center gap-1.5 transition-colors cursor-pointer whitespace-nowrap ${
                                addedKeys[blockerKey]
                                  ? 'bg-emerald-50 border-emerald-200 text-emerald-700'
                                  : flag.suggestedActionType === 'blocker'
                                    ? 'bg-[#EA580C] border-[#EA580C] text-white hover:bg-[#C2410C]'
                                    : 'bg-white border-slate-200 text-slate-700 hover:bg-slate-50'
                              }`}
                            >
                              {pendingActionKey === blockerKey ? (
                                <Loader2 className="w-3.5 h-3.5 animate-spin" aria-hidden="true" />
                              ) : addedKeys[blockerKey] ? (
                                <Check className="w-3.5 h-3.5" aria-hidden="true" />
                              ) : (
                                <Plus className="w-3.5 h-3.5" aria-hidden="true" />
                              )}
                              <span>{addedKeys[blockerKey] ? 'Added Blocker' : 'Add Blocker'}</span>
                            </button>

                            {(flag.suggestedActionType === 'timer' ||
                              flag.category === 'Quality / Curing') && (
                              <button
                                type="button"
                                disabled={pendingActionKey === timerKey || addedKeys[timerKey]}
                                onClick={() => void executeFlagConversion(flag, 'timer')}
                                className={`min-h-[44px] sm:min-h-[36px] px-3 rounded-lg border text-xs font-semibold inline-flex items-center gap-1.5 transition-colors cursor-pointer whitespace-nowrap ${
                                  addedKeys[timerKey]
                                    ? 'bg-emerald-50 border-emerald-200 text-emerald-700'
                                    : flag.suggestedActionType === 'timer'
                                      ? 'bg-[#0F172A] border-[#0F172A] text-white hover:bg-slate-800'
                                      : 'bg-white border-slate-200 text-slate-700 hover:bg-slate-50'
                                }`}
                              >
                                {pendingActionKey === timerKey ? (
                                  <Loader2 className="w-3.5 h-3.5 animate-spin" aria-hidden="true" />
                                ) : addedKeys[timerKey] ? (
                                  <Check className="w-3.5 h-3.5" aria-hidden="true" />
                                ) : (
                                  <Timer className="w-3.5 h-3.5" aria-hidden="true" />
                                )}
                                <span>{addedKeys[timerKey] ? 'Added Timer' : 'Add Timer'}</span>
                              </button>
                            )}

                            <button
                              type="button"
                              disabled={pendingActionKey === noteKey || addedKeys[noteKey]}
                              onClick={() => void executeFlagConversion(flag, 'note')}
                              className={`min-h-[44px] sm:min-h-[36px] px-3 rounded-lg border text-xs font-semibold inline-flex items-center gap-1.5 transition-colors cursor-pointer whitespace-nowrap ${
                                addedKeys[noteKey]
                                  ? 'bg-emerald-50 border-emerald-200 text-emerald-700'
                                  : 'bg-white border-slate-200 text-slate-700 hover:bg-slate-50'
                              }`}
                            >
                              {pendingActionKey === noteKey ? (
                                <Loader2 className="w-3.5 h-3.5 animate-spin" aria-hidden="true" />
                              ) : addedKeys[noteKey] ? (
                                <Check className="w-3.5 h-3.5" aria-hidden="true" />
                              ) : (
                                <StickyNote className="w-3.5 h-3.5" aria-hidden="true" />
                              )}
                              <span>{addedKeys[noteKey] ? 'Added Note' : 'Add Site Note'}</span>
                            </button>
                          </div>
                        )}

                        {actionErrorByFlag[flag.id] && (
                          <p className="text-xs text-amber-800">{actionErrorByFlag[flag.id]}</p>
                        )}

                        {showPicker && pickerState && (
                          <div className="flex flex-wrap items-center gap-2 pt-1">
                            <select
                              aria-label="Choose PM Command site"
                              value={pickerState.siteId}
                              onChange={(e) =>
                                setPickerState((prev) =>
                                  prev ? { ...prev, siteId: e.target.value } : null
                                )
                              }
                              className="min-h-[44px] sm:min-h-[36px] px-2.5 rounded-lg border border-slate-300 bg-white text-xs text-slate-900"
                            >
                              {activeSites.map((s) => (
                                <option key={s.id} value={s.id}>
                                  {s.name} ({s.engineer_name})
                                </option>
                              ))}
                            </select>
                            <button
                              type="button"
                              onClick={() =>
                                void executeFlagConversion(
                                  flag,
                                  pickerState.kind,
                                  pickerState.siteId
                                )
                              }
                              className="min-h-[44px] sm:min-h-[36px] px-3 rounded-lg bg-[#0F172A] text-white text-xs font-semibold cursor-pointer"
                            >
                              Confirm {pickerState.kind}
                            </button>
                            <button
                              type="button"
                              onClick={() => setPickerState(null)}
                              className="min-h-[44px] sm:min-h-[36px] px-3 rounded-lg border border-slate-200 text-xs text-slate-600 cursor-pointer"
                            >
                              Cancel
                            </button>
                          </div>
                        )}
                      </li>
                    );
                  })}
                </ul>
              )}

              {crossCheckFindings.length > 0 && (
                <div className="border-t border-slate-200 pt-3.5 space-y-2">
                  <p className="text-xs font-bold uppercase tracking-wider text-slate-500">
                    ERP vs PM Command Cross-Check
                  </p>
                  <ul className="divide-y divide-slate-100">
                    {crossCheckFindings.map((c, idx) => (
                      <li key={`${c.project}-${idx}`} className="py-2 first:pt-0 text-xs leading-relaxed">
                        <span
                          className={`font-bold uppercase tracking-wide ${
                            c.type === 'Mismatch'
                              ? 'text-red-700'
                              : c.type === 'Gap'
                                ? 'text-amber-700'
                                : 'text-emerald-700'
                          }`}
                        >
                          {c.type}
                        </span>
                        {' · '}
                        <span className="font-semibold text-slate-800">{c.project}</span>
                        {' — '}
                        <span className="text-slate-600">{c.detail}</span>
                      </li>
                    ))}
                  </ul>
                </div>
              )}
            </section>
          )}

          {/* Per-Site Last Report & SOP Action Plans */}
          {erpSubTab === 'sites' && sitePlans.length > 0 && (
            <section className="bg-white border border-slate-200 rounded-2xl p-4 sm:p-5 space-y-4">
              <div className="flex items-center justify-between gap-2 border-b border-slate-100 pb-3">
                <h3 className="text-base font-bold text-slate-900 flex items-center gap-2">
                  <ShieldCheck className="w-4 h-4 text-[#0F172A] shrink-0" aria-hidden="true" />
                  <span>Per-Site Last Report &amp; SOP Action Plans</span>
                </h3>
                <span className="text-xs font-mono tabular-nums text-slate-500 shrink-0">
                  {sitePlans.length} site{sitePlans.length === 1 ? '' : 's'}
                </span>
              </div>

              <ul className="divide-y divide-slate-100">
                {visibleSitePlans.map((plan) => {
                  const normKey = normSiteKey(plan.project);
                  const siteAnalysis = siteAnalysisByNorm.get(normKey);
                  const siteHistory = siteHistoryByNorm.get(normKey) ?? [];
                  const isReanalyzing = Boolean(reanalyzingSite[plan.project]);
                  const isDsrOpen = Boolean(expandedDsrSites[plan.project]);
                  const qStatus = queueState.statuses[plan.project];

                  const flagAdapter = sitePlanToConvertibleFlag(plan);
                  const matchedSiteId = resolveFlagSiteId(flagAdapter);
                  const matchedSite = matchedSiteId ? siteById.get(matchedSiteId) : undefined;
                  const blockerKey = `${activeSnapshot.id}:${plan.id}:blocker`;
                  const timerKey = `${activeSnapshot.id}:${plan.id}:timer`;
                  const noteKey = `${activeSnapshot.id}:${plan.id}:note`;
                  const saFlagPrefix = `sa-${normKey.slice(0, 14) || 'site'}-`;
                  const showPicker =
                    pickerState?.flagId === plan.id ||
                    Boolean(pickerState?.flagId?.startsWith(saFlagPrefix));
                  const isStale =
                    plan.daysSinceLastReport !== null && plan.daysSinceLastReport >= 1;
                  const offerTimer =
                    shouldOfferTimerForPlan(plan) || Boolean(siteAnalysis?.concreteDetected.detected);

                  const matchedErpProj = matchErpProjectForSite(
                    plan.project,
                    digest?.activeProjects
                  );
                  const matchedErpDocs = getErpDocumentsForSite(plan.project, digest);

                  return (
                    <li key={plan.id} className="py-4 first:pt-0 last:pb-0 space-y-2.5">
                      <div className="space-y-1">
                        <div className="flex flex-col sm:flex-row sm:items-baseline justify-between gap-1.5">
                          <p className="text-xs text-slate-500 font-medium">
                            <span className="text-sm font-bold text-slate-900">{plan.project}</span>
                            {plan.engineer ? ` · ${plan.engineer}` : ''}
                            {plan.lastReportDate ? (
                              <>
                                {' · '}
                                <span
                                  className={`font-mono tabular-nums ${
                                    isStale ? 'text-amber-700 font-semibold' : 'text-slate-600'
                                  }`}
                                >
                                  {plan.daysSinceLastReport === 0
                                    ? 'Today'
                                    : plan.daysSinceLastReport !== null
                                      ? `Shifted from ${plan.lastReportDate} (${plan.daysSinceLastReport}d ago)`
                                      : plan.lastReportDate}
                                </span>
                              </>
                            ) : null}
                            {matchedSite ? ` · Linked: ${matchedSite.name}` : ''}
                            {qStatus === 'running' ? ' · Analyzing…' : ''}
                            {qStatus === 'error' ? ' · Retry needed' : ''}
                          </p>
                          <div className="flex flex-wrap items-center gap-2 shrink-0">
                            {(siteAnalysis?.matchedSopCodes ?? plan.matchedSopCodes).length > 0 && (
                              <span className="text-[11px] font-mono font-semibold text-[#C2410C]">
                                {(siteAnalysis?.matchedSopCodes ?? plan.matchedSopCodes).join(' · ')}
                              </span>
                            )}
                            <button
                              type="button"
                              disabled={isReanalyzing || queueState.active}
                              onClick={() => void handleReanalyzeSite(plan.project)}
                              className="min-h-[36px] px-2.5 rounded-lg border border-slate-200 bg-white hover:bg-slate-50 text-[11px] font-semibold text-slate-700 inline-flex items-center gap-1 cursor-pointer disabled:opacity-50"
                            >
                              {isReanalyzing ? (
                                <Loader2 className="w-3 h-3 animate-spin" aria-hidden="true" />
                              ) : (
                                <RotateCcw className="w-3 h-3" aria-hidden="true" />
                              )}
                              <span>Re-analyze</span>
                            </button>
                            <button
                              type="button"
                              aria-expanded={isDsrOpen}
                              onClick={() =>
                                setExpandedDsrSites((prev) => ({
                                  ...prev,
                                  [plan.project]: !prev[plan.project],
                                }))
                              }
                              className="min-h-[36px] px-2.5 rounded-lg border border-slate-200 bg-white hover:bg-slate-50 text-[11px] font-semibold text-slate-700 inline-flex items-center gap-1 cursor-pointer"
                            >
                              <FileText className="w-3 h-3" aria-hidden="true" />
                              <span>Full DSR ({siteHistory.length})</span>
                            </button>
                          </div>
                        </div>
                        <p className="text-sm font-semibold text-slate-900 leading-snug">
                          {siteAnalysis?.headline || plan.stageSummary}
                        </p>
                        {matchedErpProj &&
                          (matchedErpProj.projectType ||
                            matchedErpProj.constructionMonths ||
                            matchedErpProj.targetDate ||
                            (matchedErpProj.phases?.length ?? 0) > 0 ||
                            matchedErpDocs.length > 0) && (
                            <p className="text-[11px] text-slate-600 tabular-nums leading-relaxed">
                              {[
                                matchedErpProj.projectType,
                                matchedErpProj.constructionMonths
                                  ? `${matchedErpProj.constructionMonths} mo`
                                  : '',
                                matchedErpProj.targetDate
                                  ? `Target ${matchedErpProj.targetDate}`
                                  : '',
                                matchedErpProj.phases?.length
                                  ? `${matchedErpProj.phases.length} ERP phases`
                                  : '',
                                matchedErpDocs.length > 0
                                  ? `${matchedErpDocs.length} doc${matchedErpDocs.length === 1 ? '' : 's'}`
                                  : '',
                              ]
                                .filter(Boolean)
                                .join(' · ')}
                              {matchedErpProj.includedObligations?.length
                                ? ` · Obligations: ${matchedErpProj.includedObligations.slice(0, 4).join(', ')}`
                                : ''}
                            </p>
                          )}
                        {siteAnalysis?.shiftedInterpretation && (
                          <p className="text-xs text-slate-700 leading-relaxed">
                            {siteAnalysis.shiftedInterpretation}
                          </p>
                        )}
                        {siteHistory[0]?.workPlanTomorrow && siteHistory[0].workPlanTomorrow.length > 0 && (
                          <div className="space-y-1 pt-0.5">
                            <p className="text-[10px] font-bold uppercase tracking-wide text-[#C2410C]">
                              {isStale
                                ? 'Active Today (From Next-Day Plan)'
                                : 'Next-Day Plan Queued'}
                            </p>
                            <ul className="list-disc pl-4 space-y-0.5 text-xs text-slate-800 leading-relaxed">
                              {siteHistory[0].workPlanTomorrow.map((item, idx) => (
                                <li key={idx}>{item}</li>
                              ))}
                            </ul>
                          </div>
                        )}
                      </div>

                      {siteAnalysis?.concreteDetected.detected && (
                        <p className="text-xs text-[#C2410C] font-medium leading-relaxed">
                          <span className="font-bold uppercase tracking-wide">Concrete detected</span>
                          {' · '}
                          {siteAnalysis.concreteDetected.elementLabel || 'Element'}
                          {siteAnalysis.concreteDetected.estimatedCastDate
                            ? ` (est. ${siteAnalysis.concreteDetected.estimatedCastDate})`
                            : ''}
                          {siteAnalysis.concreteDetected.summary
                            ? ` — ${siteAnalysis.concreteDetected.summary}`
                            : ''}
                        </p>
                      )}

                      {siteAnalysis && (siteAnalysis.materialCheck.summary || siteAnalysis.materialCheck.keyQuantities.length > 0) && (
                        <p className="text-xs text-slate-700 leading-relaxed">
                          <span
                            className={`font-bold uppercase tracking-wide ${stockStatusTextClass(
                              siteAnalysis.materialCheck.status
                            )}`}
                          >
                            Stock {siteAnalysis.materialCheck.status}
                          </span>
                          {' · '}
                          {siteAnalysis.materialCheck.summary}
                          {siteAnalysis.materialCheck.keyQuantities.length > 0 ? (
                            <span className="font-mono text-[11px] text-slate-500 block mt-0.5">
                              {siteAnalysis.materialCheck.keyQuantities.join(' · ')}
                            </span>
                          ) : null}
                        </p>
                      )}

                      {siteAnalysis ? (
                        <div className="space-y-1.5">
                          <p className="text-[11px] font-bold uppercase tracking-wide text-slate-500">
                            Action Checklist (SOP &amp; AI Advice)
                          </p>
                          <ul className="space-y-1 text-xs text-slate-700 leading-relaxed">
                            {siteAnalysis.checklist.map((item, idx) => (
                              <li key={idx}>
                                <span
                                  className={`font-mono text-[10px] font-bold uppercase mr-1.5 ${
                                    item.source === 'SOP' ? 'text-[#C2410C]' : 'text-slate-500'
                                  }`}
                                >
                                  {item.source === 'SOP'
                                    ? item.sopCode
                                      ? `SOP ${item.sopCode}`
                                      : 'SOP'
                                    : 'AI Advice'}
                                </span>
                                {item.text}
                              </li>
                            ))}
                          </ul>
                        </div>
                      ) : (
                        plan.actionPlan.length > 0 && (
                          <div className="space-y-1">
                            <p className="text-[11px] font-bold uppercase tracking-wide text-slate-500">
                              SOP Action Plan
                            </p>
                            <ol className="list-decimal pl-4 space-y-1 text-xs text-slate-700 leading-relaxed">
                              {plan.actionPlan.map((step, idx) => (
                                <li key={idx}>{step}</li>
                              ))}
                            </ol>
                          </div>
                        )
                      )}

                      {(siteAnalysis?.engineerDirective || plan.engineerDirective) && (
                        <p className="text-xs text-slate-700 leading-relaxed">
                          <span className="font-semibold text-slate-900">Directive:</span>{' '}
                          {siteAnalysis?.engineerDirective || plan.engineerDirective}
                        </p>
                      )}

                      {siteAnalysis && siteAnalysis.watchOuts.length > 0 ? (
                        <div className="space-y-1 text-xs text-slate-600 leading-relaxed">
                          <p className="text-[11px] font-bold uppercase tracking-wide text-slate-500">
                            Watch-Outs
                          </p>
                          <ul className="space-y-0.5">
                            {siteAnalysis.watchOuts.map((w, idx) => (
                              <li key={idx}>
                                <span
                                  className={`font-mono text-[10px] font-bold uppercase mr-1.5 ${
                                    w.source === 'SOP' ? 'text-[#C2410C]' : 'text-slate-500'
                                  }`}
                                >
                                  {w.source}
                                </span>
                                {w.text}
                              </li>
                            ))}
                          </ul>
                        </div>
                      ) : (
                        plan.nextChecks.length > 0 && (
                          <p className="text-xs text-slate-600 leading-relaxed">
                            <span className="font-semibold text-slate-800">QC checks:</span>{' '}
                            {plan.nextChecks.join(' · ')}
                          </p>
                        )
                      )}

                      {onApplyActions && (
                        <div className="flex flex-wrap items-center gap-2 pt-0.5">
                          {siteAnalysis && siteAnalysis.suggestedActions.some((a) => a.type !== 'none') ? (
                            siteAnalysis.suggestedActions
                              .filter((sa): sa is typeof sa & { type: ConvertActionKind } => sa.type !== 'none')
                              .map((sa, idx) => {
                                const saFlag = suggestedActionToFlag(
                                  plan.project,
                                  siteAnalysis.siteId || plan.siteId,
                                  siteAnalysis.engineer || plan.engineer,
                                  activeSnapshot.snapshot_date,
                                  sa,
                                  idx
                                );
                                const saKey = `${activeSnapshot.id}:${saFlag.id}:${sa.type}`;
                                const isPrimary =
                                  sa.type === 'timer'
                                    ? 'bg-[#0F172A] border-[#0F172A] text-white hover:bg-slate-800'
                                    : sa.type === 'blocker'
                                      ? 'bg-[#EA580C] border-[#EA580C] text-white hover:bg-[#C2410C]'
                                      : 'bg-white border-slate-200 text-slate-700 hover:bg-slate-50';
                                return (
                                  <button
                                    key={saKey}
                                    type="button"
                                    disabled={pendingActionKey === saKey || addedKeys[saKey]}
                                    onClick={() => void executeFlagConversion(saFlag, sa.type)}
                                    className={`min-h-[44px] sm:min-h-[36px] px-3 rounded-lg border text-xs font-semibold inline-flex items-center gap-1.5 transition-colors cursor-pointer ${
                                      addedKeys[saKey]
                                        ? 'bg-emerald-50 border-emerald-200 text-emerald-700'
                                        : isPrimary
                                    }`}
                                  >
                                  {pendingActionKey === saKey ? (
                                    <Loader2 className="w-3.5 h-3.5 animate-spin" aria-hidden="true" />
                                  ) : addedKeys[saKey] ? (
                                    <Check className="w-3.5 h-3.5" aria-hidden="true" />
                                  ) : sa.type === 'timer' ? (
                                    <Timer className="w-3.5 h-3.5" aria-hidden="true" />
                                  ) : sa.type === 'blocker' ? (
                                    <Plus className="w-3.5 h-3.5" aria-hidden="true" />
                                  ) : (
                                    <StickyNote className="w-3.5 h-3.5" aria-hidden="true" />
                                  )}
                                  <span className="truncate max-w-[200px]">
                                    {addedKeys[saKey]
                                      ? `Added ${sa.type}`
                                      : `+ ${
                                          sa.type === 'timer'
                                            ? `Timer: ${sa.elementLabel || 'Pour'}`
                                            : sa.type === 'blocker'
                                              ? 'Blocker'
                                              : 'Note'
                                        }`}
                                  </span>
                                </button>
                              );
                            })
                          ) : (
                            <>
                              <button
                                type="button"
                                disabled={pendingActionKey === blockerKey || addedKeys[blockerKey]}
                                onClick={() => void executeFlagConversion(flagAdapter, 'blocker')}
                                className={`min-h-[44px] sm:min-h-[36px] px-3 rounded-lg border text-xs font-semibold inline-flex items-center gap-1.5 transition-colors cursor-pointer whitespace-nowrap ${
                                  addedKeys[blockerKey]
                                    ? 'bg-emerald-50 border-emerald-200 text-emerald-700'
                                    : plan.suggestedActionType === 'blocker'
                                      ? 'bg-[#EA580C] border-[#EA580C] text-white hover:bg-[#C2410C]'
                                      : 'bg-white border-slate-200 text-slate-700 hover:bg-slate-50'
                                }`}
                              >
                                {pendingActionKey === blockerKey ? (
                                  <Loader2 className="w-3.5 h-3.5 animate-spin" aria-hidden="true" />
                                ) : addedKeys[blockerKey] ? (
                                  <Check className="w-3.5 h-3.5" aria-hidden="true" />
                                ) : (
                                  <Plus className="w-3.5 h-3.5" aria-hidden="true" />
                                )}
                                <span>{addedKeys[blockerKey] ? 'Added Blocker' : 'Add Blocker'}</span>
                              </button>

                              {offerTimer && (
                                <button
                                  type="button"
                                  disabled={pendingActionKey === timerKey || addedKeys[timerKey]}
                                  onClick={() => void executeFlagConversion(flagAdapter, 'timer')}
                                  className={`min-h-[44px] sm:min-h-[36px] px-3 rounded-lg border text-xs font-semibold inline-flex items-center gap-1.5 transition-colors cursor-pointer whitespace-nowrap ${
                                    addedKeys[timerKey]
                                      ? 'bg-emerald-50 border-emerald-200 text-emerald-700'
                                      : plan.suggestedActionType === 'timer'
                                        ? 'bg-[#0F172A] border-[#0F172A] text-white hover:bg-slate-800'
                                        : 'bg-white border-slate-200 text-slate-700 hover:bg-slate-50'
                                  }`}
                                >
                                  {pendingActionKey === timerKey ? (
                                    <Loader2 className="w-3.5 h-3.5 animate-spin" aria-hidden="true" />
                                  ) : addedKeys[timerKey] ? (
                                    <Check className="w-3.5 h-3.5" aria-hidden="true" />
                                  ) : (
                                    <Timer className="w-3.5 h-3.5" aria-hidden="true" />
                                  )}
                                  <span>{addedKeys[timerKey] ? 'Added Timer' : 'Add Timer'}</span>
                                </button>
                              )}

                              <button
                                type="button"
                                disabled={pendingActionKey === noteKey || addedKeys[noteKey]}
                                onClick={() => void executeFlagConversion(flagAdapter, 'note')}
                                className={`min-h-[44px] sm:min-h-[36px] px-3 rounded-lg border text-xs font-semibold inline-flex items-center gap-1.5 transition-colors cursor-pointer whitespace-nowrap ${
                                  addedKeys[noteKey]
                                    ? 'bg-emerald-50 border-emerald-200 text-emerald-700'
                                    : 'bg-white border-slate-200 text-slate-700 hover:bg-slate-50'
                                }`}
                              >
                                {pendingActionKey === noteKey ? (
                                  <Loader2 className="w-3.5 h-3.5 animate-spin" aria-hidden="true" />
                                ) : addedKeys[noteKey] ? (
                                  <Check className="w-3.5 h-3.5" aria-hidden="true" />
                                ) : (
                                  <StickyNote className="w-3.5 h-3.5" aria-hidden="true" />
                                )}
                                <span>{addedKeys[noteKey] ? 'Added Note' : 'Add Site Note'}</span>
                              </button>
                            </>
                          )}
                        </div>
                      )}

                      {isDsrOpen && <FullDsrHistoryDrawer reports={siteHistory} />}

                      {actionErrorByFlag[plan.id] && (
                        <p className="text-xs text-amber-800">{actionErrorByFlag[plan.id]}</p>
                      )}

                      {showPicker && pickerState && (
                        <div className="flex flex-wrap items-center gap-2 pt-1">
                          <select
                            aria-label="Choose PM Command site"
                            value={pickerState.siteId}
                            onChange={(e) =>
                              setPickerState((prev) =>
                                prev ? { ...prev, siteId: e.target.value } : null
                              )
                            }
                            className="min-h-[44px] sm:min-h-[36px] px-2.5 rounded-lg border border-slate-300 bg-white text-xs text-slate-900"
                          >
                            {activeSites.map((s) => (
                              <option key={s.id} value={s.id}>
                                {s.name} ({s.engineer_name})
                              </option>
                            ))}
                          </select>
                          <button
                            type="button"
                            onClick={() =>
                              void executeFlagConversion(
                                pickerState.flag ?? flagAdapter,
                                pickerState.kind,
                                pickerState.siteId
                              )
                            }
                            className="min-h-[44px] sm:min-h-[36px] px-3 rounded-lg bg-[#0F172A] text-white text-xs font-semibold cursor-pointer"
                          >
                            Confirm {pickerState.kind}
                          </button>
                          <button
                            type="button"
                            onClick={() => setPickerState(null)}
                            className="min-h-[44px] sm:min-h-[36px] px-3 rounded-lg border border-slate-200 text-xs text-slate-600 cursor-pointer"
                          >
                            Cancel
                          </button>
                        </div>
                      )}
                    </li>
                  );
                })}
              </ul>

              {sitePlans.length > 6 && (
                <div className="border-t border-slate-100 pt-3">
                  <button
                    type="button"
                    onClick={() => setShowAllSitePlans((v) => !v)}
                    className="min-h-[44px] sm:min-h-[36px] px-3 rounded-lg border border-slate-200 text-xs font-semibold text-slate-700 hover:bg-slate-50 inline-flex items-center gap-1.5 cursor-pointer"
                  >
                    {showAllSitePlans ? (
                      <>
                        <ChevronUp className="w-3.5 h-3.5" aria-hidden="true" />
                        <span>Show fewer</span>
                      </>
                    ) : (
                      <>
                        <ChevronDown className="w-3.5 h-3.5" aria-hidden="true" />
                        <span>Show all {sitePlans.length} sites</span>
                      </>
                    )}
                  </button>
                </div>
              )}
            </section>
          )}

          {/* Per-Engineer Directive Cards (1-col mobile, 2-col lg) */}
          {erpSubTab === 'schedule' && activeEngineerDirectives.length > 0 && (
            <section className="space-y-3">
              <div className="flex items-center justify-between px-1">
                <h3 className="text-xs font-bold uppercase tracking-wider text-slate-500 flex items-center gap-1.5">
                  <Users className="w-3.5 h-3.5" aria-hidden="true" />
                  <span>
                    {scheduleDay === 'tomorrow'
                      ? "Tomorrow's Engineer Directives (WhatsApp Ready)"
                      : 'Engineer Directives (WhatsApp Ready)'}
                  </span>
                </h3>
                <span className="text-xs font-mono tabular-nums text-slate-500">
                  {activeEngineerDirectives.length} engineer{activeEngineerDirectives.length === 1 ? '' : 's'}
                </span>
              </div>

              <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
                {activeEngineerDirectives.map((dir) => {
                  const copyId = `eng-${scheduleDay}-${dir.engineer}`;
                  const isCopied = copiedKey === copyId;
                  return (
                    <article
                      key={`${scheduleDay}-${dir.engineer}`}
                      className="bg-white border border-slate-200 rounded-2xl p-4 sm:p-5 flex flex-col justify-between gap-4"
                    >
                      <div className="space-y-3">
                        <div className="flex items-start justify-between gap-3">
                          <div className="min-w-0 space-y-0.5">
                            <h4 className="text-base font-bold text-slate-900">{dir.engineer}</h4>
                            {dir.sites.length > 0 && (
                              <p className="text-xs text-slate-500 leading-snug">
                                {dir.sites.join(' · ')}
                              </p>
                            )}
                            {dir.sopRefs && dir.sopRefs.length > 0 && (
                              <p className="text-[11px] font-mono font-semibold text-[#C2410C] leading-snug">
                                {dir.sopRefs.join(' · ')}
                              </p>
                            )}
                          </div>
                          {dir.missingReports.length > 0 && (
                            <span className="text-xs font-semibold text-red-700 shrink-0 font-mono tabular-nums">
                              {dir.missingReports.length} missing DSR
                            </span>
                          )}
                        </div>

                        {dir.missingReports.length > 0 && (
                          <p className="text-xs text-red-700">
                            <span className="font-semibold">Missing DSR:</span>{' '}
                            {dir.missingReports.join(', ')}
                          </p>
                        )}

                        {dir.sopPlan && dir.sopPlan.length > 0 && (
                          <div className="space-y-1">
                            <p className="text-[11px] font-bold uppercase tracking-wide text-slate-500">
                              SOP Plan
                            </p>
                            <ol className="list-decimal pl-4 space-y-1 text-xs text-slate-700 leading-relaxed">
                              {dir.sopPlan.map((step, idx) => (
                                <li key={idx}>{step}</li>
                              ))}
                            </ol>
                          </div>
                        )}

                        {dir.priorities.length > 0 && (
                          <div className="space-y-1">
                            <p className="text-[11px] font-bold uppercase tracking-wide text-slate-500">
                              {scheduleDay === 'tomorrow' ? 'Directives Tomorrow' : 'Directives Today'}
                            </p>
                            <ul className="list-disc pl-4 space-y-1 text-xs text-slate-700 leading-relaxed">
                              {dir.priorities.map((p, idx) => (
                                <li key={idx}>{p}</li>
                              ))}
                            </ul>
                          </div>
                        )}

                        {dir.watchOuts.length > 0 && (
                          <div className="space-y-1">
                            <p className="text-[11px] font-bold uppercase tracking-wide text-slate-500">
                              Watch-Outs
                            </p>
                            <ul className="list-disc pl-4 space-y-1 text-xs text-slate-600 leading-relaxed">
                              {dir.watchOuts.map((w, idx) => (
                                <li key={idx}>{w}</li>
                              ))}
                            </ul>
                          </div>
                        )}
                      </div>

                      {dir.whatsappMessage && (
                        <div className="border-t border-slate-200 pt-3.5 space-y-2.5">
                          <div className="flex items-center justify-between gap-2">
                            <span className="text-[11px] font-bold uppercase tracking-wide text-slate-500 inline-flex items-center gap-1.5">
                              <MessageSquare className="w-3.5 h-3.5" aria-hidden="true" />
                              WhatsApp Draft
                            </span>
                            <button
                              type="button"
                              onClick={() => void handleCopyText(copyId, dir.whatsappMessage)}
                              className={`min-h-[44px] sm:min-h-[36px] px-3 rounded-lg border text-xs font-semibold inline-flex items-center gap-1.5 transition-colors cursor-pointer whitespace-nowrap ${
                                isCopied
                                  ? 'bg-emerald-50 border-emerald-200 text-emerald-700'
                                  : 'bg-[#0F172A] border-[#0F172A] text-white hover:bg-slate-800'
                              }`}
                            >
                              {isCopied ? (
                                <Check className="w-3.5 h-3.5" aria-hidden="true" />
                              ) : (
                                <ClipboardCopy className="w-3.5 h-3.5" aria-hidden="true" />
                              )}
                              <span>{isCopied ? 'Copied' : 'Copy WhatsApp'}</span>
                            </button>
                          </div>
                          <pre className="text-xs text-slate-700 whitespace-pre-wrap font-sans leading-relaxed bg-slate-50/70 rounded-lg p-3">
                            {dir.whatsappMessage}
                          </pre>
                        </div>
                      )}
                    </article>
                  );
                })}
              </div>
            </section>
          )}

          {/* Simon / CEO Brief (More tab) & Procurement / Store List (Alerts tab) */}
          {erpSubTab === 'more' && simonBrief && (
            <section className="bg-white border border-slate-200 rounded-2xl p-4 sm:p-5 flex flex-col justify-between gap-4">
                  <div className="space-y-3">
                    <div className="flex items-start justify-between gap-3 border-b border-slate-100 pb-3">
                      <div className="min-w-0">
                        <h3 className="text-base font-bold text-slate-900 flex items-center gap-2">
                          <Briefcase className="w-4 h-4 text-slate-500 shrink-0" aria-hidden="true" />
                          <span>Simon / CEO Brief</span>
                        </h3>
                        <p className="text-xs text-slate-600 mt-0.5">{simonBrief.headline}</p>
                      </div>
                      <button
                        type="button"
                        onClick={() => void handleCopyText('simon', simonBrief.copyText)}
                        className={`min-h-[44px] sm:min-h-[36px] px-3 rounded-lg border text-xs font-semibold inline-flex items-center gap-1.5 transition-colors cursor-pointer whitespace-nowrap shrink-0 ${
                          copiedKey === 'simon'
                            ? 'bg-emerald-50 border-emerald-200 text-emerald-700'
                            : 'bg-white border-slate-200 text-slate-700 hover:bg-slate-50'
                        }`}
                      >
                        {copiedKey === 'simon' ? (
                          <Check className="w-3.5 h-3.5" aria-hidden="true" />
                        ) : (
                          <ClipboardCopy className="w-3.5 h-3.5" aria-hidden="true" />
                        )}
                        <span>{copiedKey === 'simon' ? 'Copied' : 'Copy Brief'}</span>
                      </button>
                    </div>

                    {simonBrief.bullets.length > 0 && (
                      <ul className="list-disc pl-4 space-y-1 text-xs text-slate-700 leading-relaxed">
                        {simonBrief.bullets.map((b, idx) => (
                          <li key={idx}>{b}</li>
                        ))}
                      </ul>
                    )}

                    {simonBrief.approvalsNeeded.length > 0 && (
                      <div className="space-y-1 pt-1">
                        <p className="text-[11px] font-bold uppercase tracking-wide text-[#C2410C]">
                          Approvals Needed
                        </p>
                        <ul className="list-disc pl-4 space-y-1 text-xs text-slate-700">
                          {simonBrief.approvalsNeeded.map((a, idx) => (
                            <li key={idx}>{a}</li>
                          ))}
                        </ul>
                      </div>
                    )}

                    {simonBrief.escalations.length > 0 && (
                      <div className="space-y-1 pt-1">
                        <p className="text-[11px] font-bold uppercase tracking-wide text-red-700">
                          Escalations
                        </p>
                        <ul className="list-disc pl-4 space-y-1 text-xs text-slate-700">
                          {simonBrief.escalations.map((e, idx) => (
                            <li key={idx}>{e}</li>
                          ))}
                        </ul>
                      </div>
                    )}
                  </div>
            </section>
          )}

          {erpSubTab === 'alerts' && procurementList && (
            <section className="bg-white border border-slate-200 rounded-2xl p-4 sm:p-5 flex flex-col justify-between gap-4">
                  <div className="space-y-3">
                    <div className="flex items-start justify-between gap-3 border-b border-slate-100 pb-3">
                      <div className="min-w-0">
                        <h3 className="text-base font-bold text-slate-900 flex items-center gap-2">
                          <Package className="w-4 h-4 text-slate-500 shrink-0" aria-hidden="true" />
                          <span>Procurement / Store List</span>
                        </h3>
                        <p className="text-xs text-slate-600 mt-0.5">
                          {procurementList.waitingTransfersNote}
                        </p>
                      </div>
                      <button
                        type="button"
                        onClick={() =>
                          void handleCopyText('procurement', procurementList.copyText)
                        }
                        className={`min-h-[44px] sm:min-h-[36px] px-3 rounded-lg border text-xs font-semibold inline-flex items-center gap-1.5 transition-colors cursor-pointer whitespace-nowrap shrink-0 ${
                          copiedKey === 'procurement'
                            ? 'bg-emerald-50 border-emerald-200 text-emerald-700'
                            : 'bg-white border-slate-200 text-slate-700 hover:bg-slate-50'
                        }`}
                      >
                        {copiedKey === 'procurement' ? (
                          <Check className="w-3.5 h-3.5" aria-hidden="true" />
                        ) : (
                          <ClipboardCopy className="w-3.5 h-3.5" aria-hidden="true" />
                        )}
                        <span>{copiedKey === 'procurement' ? 'Copied' : 'Copy List'}</span>
                      </button>
                    </div>

                    {procurementList.urgentItems.length === 0 ? (
                      <p className="text-xs text-slate-500">
                        No urgent material shortages flagged in this snapshot.
                      </p>
                    ) : (
                      <ul className="divide-y divide-slate-100">
                        {procurementList.urgentItems.map((item, idx) => (
                          <li key={`${item.item}-${idx}`} className="py-2 first:pt-0 text-xs space-y-0.5">
                            <p className="text-slate-900 font-semibold">
                              <span
                                className={`uppercase font-bold mr-1.5 ${severityTextClass(
                                  item.urgency
                                )}`}
                              >
                                {item.urgency}
                              </span>
                              · {item.item}
                              <span className="font-normal text-slate-500"> · {item.project}</span>
                            </p>
                            {item.reason && <p className="text-slate-600">{item.reason}</p>}
                          </li>
                        ))}
                      </ul>
                    )}
                  </div>
            </section>
          )}

          {/* Executive Summary + Prioritized Actions */}
          {erpSubTab === 'more' && (
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-4">
            <section className="lg:col-span-6 bg-white border border-slate-200 rounded-2xl p-4 sm:p-5 space-y-3">
              <div className="flex items-center justify-between gap-2 border-b border-slate-100 pb-3">
                <h3 className="text-base font-bold text-slate-900">Executive Summary</h3>
                <span className="text-[11px] font-mono text-slate-500 tabular-nums">
                  {activeSnapshot.snapshot_date}
                </span>
              </div>
              <SafeSummaryMarkdown markdown={activeSnapshot.summary_markdown} />
            </section>

            <section className="lg:col-span-6 bg-white border border-slate-200 rounded-2xl p-4 sm:p-5 space-y-3">
              <div className="flex items-center justify-between gap-2 border-b border-slate-100 pb-3">
                <h3 className="text-base font-bold text-slate-900">Urgent Action Items</h3>
                <span className="text-xs font-mono text-slate-500 tabular-nums">
                  {actionItems.length} prioritized
                </span>
              </div>

              {actionItems.length === 0 ? (
                <p className="text-sm text-slate-500 py-4 text-center">
                  No urgent blockers or approvals flagged in this snapshot.
                </p>
              ) : (
                <ul className="divide-y divide-slate-100">
                  {actionItems.map((item, idx) => (
                    <li key={`${item.category}-${item.project}-${idx}`} className="py-2.5 first:pt-0 space-y-1">
                      <p className="text-[11px] text-slate-500 font-medium">
                        <span className={`font-bold uppercase tracking-wide ${severityTextClass(item.priority)}`}>
                          {item.priority}
                        </span>
                        {' · '}
                        <span className="font-semibold text-slate-700">
                          {item.project || 'General'}
                        </span>
                        {' · '}
                        <span>{item.category}</span>
                        {item.owner ? ` · ${item.owner}` : ''}
                      </p>
                      <p className="text-sm font-semibold text-slate-900 leading-snug">
                        {item.title}
                      </p>
                      {item.detail && (
                        <p className="text-xs text-slate-600 leading-relaxed">{item.detail}</p>
                      )}
                    </li>
                  ))}
                </ul>
              )}
            </section>
          </div>
          )}

          {/* Expandable Verification Drill-Downs (scoped by active sub-tab) */}
          <section className="space-y-2.5">
            <h3 className="text-xs font-bold uppercase tracking-wider text-slate-500 px-1">
              {erpSubTab === 'sites'
                ? '7-Day Reports & Site History'
                : erpSubTab === 'alerts'
                  ? 'Low-Stock Materials & Transfers'
                  : erpSubTab === 'more'
                    ? 'Approvals, Verifications & Team Admin'
                    : 'Quick Jump'}
            </h3>

            {erpSubTab === 'schedule' && (
              <div className="bg-white border border-slate-200 rounded-xl p-3.5 flex flex-wrap items-center justify-between gap-2 text-xs text-slate-600">
                <span>Need full DSR history, red flags, or approvals?</span>
                <div className="flex flex-wrap items-center gap-3">
                  <button
                    type="button"
                    onClick={() => handleSelectSubTab('sites')}
                    className="min-h-[36px] font-semibold text-[#C2410C] hover:underline cursor-pointer"
                  >
                    Open Sites
                  </button>
                  <button
                    type="button"
                    onClick={() => handleSelectSubTab('alerts')}
                    className="min-h-[36px] font-semibold text-[#C2410C] hover:underline cursor-pointer"
                  >
                    Open Alerts
                  </button>
                  <button
                    type="button"
                    onClick={() => handleSelectSubTab('more')}
                    className="min-h-[36px] font-semibold text-[#C2410C] hover:underline cursor-pointer"
                  >
                    Open More
                  </button>
                </div>
              </div>
            )}

            {erpSubTab === 'sites' && (
            <>
            <ExpandableSection
              title="Daily Reports (Work Items, Materials & Requirements)"
              count={recentReports.length}
              icon={<FileText className="w-4 h-4" aria-hidden="true" />}
              defaultOpen={recentReports.some((r) => Boolean(r.workItems?.length || r.requirementItems?.length))}
            >
              {recentReports.length === 0 ? (
                <p className="text-xs text-slate-500">No recent daily reports in this snapshot.</p>
              ) : (
                <ul className="divide-y divide-slate-200 bg-white border border-slate-200 rounded-xl px-3.5">
                  {recentReports.map((rep) => (
                    <li key={rep.id || `${rep.project}-${rep.date}`} className="py-3 text-xs space-y-1.5">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <span className="font-semibold text-slate-900">
                          {rep.project || 'Site'}
                          <span className="font-normal text-slate-500">
                            {' · '}
                            {[rep.date, rep.status, rep.weather].filter(Boolean).join(' · ')}
                          </span>
                        </span>
                        {rep.manpowerNote && (
                          <span className="text-slate-600 font-mono text-[11px]">
                            Manpower: {rep.manpowerNote}
                          </span>
                        )}
                      </div>

                      {rep.workItems && rep.workItems.length > 0 && (
                        <p className="text-slate-700 leading-relaxed">
                          <span className="font-semibold text-slate-900">Work done:</span>{' '}
                          {rep.workItems.join(' · ')}
                        </p>
                      )}
                      {rep.receivedSummary && (
                        <p className="text-emerald-800 leading-relaxed">
                          <span className="font-semibold">Received:</span> {rep.receivedSummary}
                        </p>
                      )}
                      {rep.consumedSummary && (
                        <p className="text-slate-700 leading-relaxed">
                          <span className="font-semibold text-slate-900">Consumed:</span>{' '}
                          {rep.consumedSummary}
                        </p>
                      )}
                      {rep.requirementItems && rep.requirementItems.length > 0 ? (
                        <p className="text-[#C2410C] leading-relaxed">
                          <span className="font-semibold">Requirements:</span>{' '}
                          {rep.requirementItems.join(' · ')}
                        </p>
                      ) : rep.requirementCount > 0 ? (
                        <p className="text-slate-500 font-mono tabular-nums">
                          {rep.requirementCount} requirement row(s)
                        </p>
                      ) : null}
                      {rep.problems && (
                        <p className="text-red-700 leading-relaxed">
                          <span className="font-semibold">Problem:</span> {rep.problems}
                        </p>
                      )}
                      {rep.decisions && (
                        <p className="text-slate-600 leading-relaxed">
                          <span className="font-semibold text-slate-800">Decision:</span>{' '}
                          {rep.decisions}
                        </p>
                      )}
                      {rep.reviewNote && (
                        <p className="text-slate-500 italic">Review: {rep.reviewNote}</p>
                      )}
                    </li>
                  ))}
                </ul>
              )}
            </ExpandableSection>

            {lastSiteReports.length > 0 && (
              <ExpandableSection
                title="Last Saved Report Per Active Site"
                count={lastSiteReports.length}
                icon={<ClipboardCheck className="w-4 h-4" aria-hidden="true" />}
              >
                <ul className="divide-y divide-slate-200 bg-white border border-slate-200 rounded-xl px-3.5">
                  {lastSiteReports.map((rep) => {
                    const isStale =
                      rep.daysSinceLastReport !== null && rep.daysSinceLastReport >= 2;
                    return (
                      <li
                        key={`${rep.code}-${rep.project}-${rep.lastReportDate}`}
                        className="py-3 text-xs space-y-1.5"
                      >
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <span className="font-semibold text-slate-900">
                            {rep.project}
                            <span className="font-normal text-slate-500">
                              {' · '}
                              {[rep.code, rep.engineer || 'Unassigned', rep.status, rep.weather]
                                .filter(Boolean)
                                .join(' · ')}
                            </span>
                          </span>
                          <span
                            className={`font-mono tabular-nums text-[11px] ${
                              isStale ? 'text-red-700 font-semibold' : 'text-slate-600'
                            }`}
                          >
                            {rep.daysSinceLastReport === 0
                              ? `Today (${rep.lastReportDate})`
                              : rep.daysSinceLastReport !== null
                                ? `${rep.daysSinceLastReport}d ago (${rep.lastReportDate})`
                                : rep.lastReportDate}
                          </span>
                        </div>
                        {rep.manpowerNote && (
                          <p className="text-slate-600 font-mono text-[11px]">
                            Manpower: {rep.manpowerNote}
                          </p>
                        )}
                        {rep.workItems.length > 0 && (
                          <p className="text-slate-700 leading-relaxed">
                            <span className="font-semibold text-slate-900">Work done:</span>{' '}
                            {rep.workItems.join(' · ')}
                          </p>
                        )}
                        {rep.receivedSummary && (
                          <p className="text-emerald-800 leading-relaxed">
                            <span className="font-semibold">Received:</span> {rep.receivedSummary}
                          </p>
                        )}
                        {rep.consumedSummary && (
                          <p className="text-slate-700 leading-relaxed">
                            <span className="font-semibold text-slate-900">Consumed:</span>{' '}
                            {rep.consumedSummary}
                          </p>
                        )}
                        {rep.requirementItems.length > 0 && (
                          <p className="text-[#C2410C] leading-relaxed">
                            <span className="font-semibold">Requirements:</span>{' '}
                            {rep.requirementItems.join(' · ')}
                          </p>
                        )}
                        {rep.problems && (
                          <p className="text-red-700 leading-relaxed">
                            <span className="font-semibold">Problem:</span> {rep.problems}
                          </p>
                        )}
                        {rep.decisions && (
                          <p className="text-slate-600 leading-relaxed">
                            <span className="font-semibold text-slate-800">Decision:</span>{' '}
                            {rep.decisions}
                          </p>
                        )}
                        {rep.reviewNote && (
                          <p className="text-slate-500 italic">Review: {rep.reviewNote}</p>
                        )}
                      </li>
                    );
                  })}
                </ul>
              </ExpandableSection>
            )}

            {sevenDayTrends.length > 0 && (
              <ExpandableSection
                title="7-Day Project Activity & Repeated Issues"
                count={sevenDayTrends.length}
                icon={<TrendingDown className="w-4 h-4" aria-hidden="true" />}
              >
                <div className="space-y-3 text-xs">
                  {sevenDayTrends.map((proj) => (
                    <div
                      key={proj.project}
                      className="bg-white border border-slate-200 rounded-xl p-3 space-y-2"
                    >
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <span className="font-semibold text-slate-900">
                          {proj.project}
                          {proj.engineer ? (
                            <span className="font-normal text-slate-500"> · {proj.engineer}</span>
                          ) : null}
                        </span>
                        <span className="font-mono tabular-nums text-[11px] text-slate-600">
                          {proj.reportCount7d} report{proj.reportCount7d === 1 ? '' : 's'} / 7d
                          {proj.problemDays7d > 0 ? (
                            <span className="text-red-700 font-semibold">
                              {' · '}
                              {proj.problemDays7d} problem day{proj.problemDays7d === 1 ? '' : 's'}
                            </span>
                          ) : null}
                        </span>
                      </div>
                      <ul className="divide-y divide-slate-100">
                        {proj.days.map((d, idx) => (
                          <li key={`${d.date}-${idx}`} className="py-1.5 first:pt-0 last:pb-0 text-slate-600">
                            <span className="font-mono text-slate-800 font-medium">{d.date}</span>
                            {d.workSummary ? ` · ${d.workSummary}` : ' · No work summary'}
                            {d.problems ? (
                              <span className="text-red-700"> · Issue: {d.problems}</span>
                            ) : null}
                            {d.manpowerNote ? ` · Manpower: ${d.manpowerNote}` : ''}
                          </li>
                        ))}
                      </ul>
                    </div>
                  ))}
                </div>
              </ExpandableSection>
            )}
            </>
            )}

            {erpSubTab === 'alerts' && (
            <ExpandableSection
              title="Low-Stock Materials & Transfers"
              count={lowStockItems.length}
              icon={<PackageX className="w-4 h-4" aria-hidden="true" />}
              defaultOpen={lowStockItems.length > 0 && !pmBriefing}
            >
              <div className="space-y-3">
                <p className="text-xs text-slate-600 tabular-nums">
                  Transfers waiting: <strong>{digest?.transfersWaiting ?? 0}</strong>
                  {digest?.stockAsOf ? ` · Stock as of ${digest.stockAsOf}` : ''}
                </p>
                {lowStockItems.length === 0 ? (
                  <p className="text-xs text-slate-500">All tracked materials are above minimum levels.</p>
                ) : (
                  <div className="overflow-x-auto bg-white border border-slate-200 rounded-xl px-3">
                    <table className="w-full text-left text-xs border-collapse">
                      <thead>
                        <tr className="border-b border-slate-200 text-slate-500">
                          <th className="py-2 pr-3 font-semibold">Material</th>
                          <th className="py-2 pr-3 font-semibold">Total</th>
                          <th className="py-2 pr-3 font-semibold">Min</th>
                          <th className="py-2 font-semibold">Sites</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-100">
                        {lowStockItems.map((m) => (
                          <tr key={m.key || m.name}>
                            <td className="py-2 pr-3 font-medium text-slate-900">
                              {m.name}
                              {m.category && (
                                <span className="block text-[11px] text-slate-500 font-normal">
                                  {m.category}
                                </span>
                              )}
                            </td>
                            <td
                              className={`py-2 pr-3 font-mono tabular-nums font-semibold ${
                                m.total <= 0 ? 'text-red-700' : 'text-[#EA580C]'
                              }`}
                            >
                              {m.total} {m.unit}
                            </td>
                            <td className="py-2 pr-3 font-mono tabular-nums text-slate-600">
                              {m.minimum} {m.unit}
                            </td>
                            <td className="py-2 text-slate-600">
                              {m.affectedSites.length > 0
                                ? m.affectedSites.join(', ')
                                : `${m.siteCount} site(s)`}
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )}
              </div>
            </ExpandableSection>
            )}

            {erpSubTab === 'more' && (
            <>
            <ExpandableSection
              title="Awaiting PM Approval Records"
              count={awaitingRecords.length}
              icon={<ClipboardCheck className="w-4 h-4" aria-hidden="true" />}
            >
              {awaitingRecords.length === 0 ? (
                <p className="text-xs text-slate-500">No records currently awaiting PM approval.</p>
              ) : (
                <ul className="divide-y divide-slate-200 bg-white border border-slate-200 rounded-xl px-3.5">
                  {awaitingRecords.map((rec) => (
                    <li key={rec.id || rec.reference} className="py-3 text-xs space-y-1">
                      <div className="flex items-center justify-between gap-2 flex-wrap">
                        <span className="font-semibold text-slate-900">
                          {rec.reference || 'Record'} · {rec.project || 'General'}
                        </span>
                        <span className="font-mono text-[11px] text-slate-500">
                          {rec.status} {rec.date ? `· ${rec.date}` : ''}
                        </span>
                      </div>
                      {rec.approvalReason && <p className="text-slate-700">{rec.approvalReason}</p>}
                      {rec.lineSummary && <p className="text-slate-500">{rec.lineSummary}</p>}
                      <p className="text-[11px] text-slate-400">
                        Requested by: {rec.requestedBy || '—'}
                        {rec.requiredDate ? ` · Required: ${rec.requiredDate}` : ''}
                      </p>
                    </li>
                  ))}
                </ul>
              )}
            </ExpandableSection>

            <ExpandableSection
              title="Pending Verifications & Sent-Back Weekly Reports"
              count={pendingVerifications.length + sentBackWeekly.length}
              icon={<ShieldCheck className="w-4 h-4" aria-hidden="true" />}
            >
              <div className="space-y-3">
                {pendingVerifications.length > 0 && (
                  <div className="space-y-1.5">
                    <p className="text-[11px] font-bold uppercase tracking-wide text-slate-500">
                      Verifications ({pendingVerifications.length})
                    </p>
                    <ul className="divide-y divide-slate-200 bg-white border border-slate-200 rounded-xl px-3.5">
                      {pendingVerifications.map((v) => (
                        <li
                          key={v.id}
                          className="py-2.5 text-xs flex items-start justify-between gap-3"
                        >
                          <div className="min-w-0">
                            <p className="font-medium text-slate-900">
                              {v.summary || 'Verification item'}
                            </p>
                            <p className="text-slate-500">
                              {v.project || 'General'} · {v.createdByName || 'Team'}
                            </p>
                          </div>
                          <span className="font-mono text-[11px] text-slate-500 shrink-0">
                            {v.date || v.status}
                          </span>
                        </li>
                      ))}
                    </ul>
                  </div>
                )}

                {sentBackWeekly.length > 0 && (
                  <div className="space-y-1.5">
                    <p className="text-[11px] font-bold uppercase tracking-wide text-slate-500">
                      Sent-Back Weekly Reports ({sentBackWeekly.length})
                    </p>
                    <ul className="divide-y divide-slate-200 bg-white border border-slate-200 rounded-xl px-3.5">
                      {sentBackWeekly.map((w) => (
                        <li
                          key={w.id}
                          className="py-2.5 text-xs flex items-start justify-between gap-3"
                        >
                          <div className="min-w-0">
                            <p className="font-medium text-slate-900">{w.project || 'Project'}</p>
                            <p className="text-slate-500">
                              {w.engineer || 'Engineer'} · {w.start} → {w.end}
                            </p>
                          </div>
                          <span className="font-medium text-[#EA580C] shrink-0">{w.status}</span>
                        </li>
                      ))}
                    </ul>
                  </div>
                )}

                {pendingVerifications.length === 0 && sentBackWeekly.length === 0 && (
                  <p className="text-xs text-slate-500">
                    No pending verifications or sent-back weekly reports.
                  </p>
                )}
              </div>
            </ExpandableSection>

            <ExpandableSection
              title="Pending Leave & Manager Attendance"
              count={pendingLeaves.length}
              icon={<CalendarClock className="w-4 h-4" aria-hidden="true" />}
            >
              <div className="space-y-3 text-xs">
                {digest?.attendanceToday && (
                  <div className="bg-white border border-slate-200 rounded-xl p-3 flex flex-wrap items-center gap-4 tabular-nums">
                    <span className="font-semibold text-slate-900">
                      Attendance ({digest.attendanceToday.today}):
                    </span>
                    <span className="text-emerald-700">
                      Present: {digest.attendanceToday.presentCount}
                    </span>
                    <span className="text-red-700">
                      Absent: {digest.attendanceToday.absentCount}
                    </span>
                    <span className="text-amber-700">
                      Pending: {digest.attendanceToday.pendingCount}
                    </span>
                  </div>
                )}

                {pendingLeaves.length === 0 ? (
                  <p className="text-slate-500">No pending leave requests.</p>
                ) : (
                  <ul className="divide-y divide-slate-200 bg-white border border-slate-200 rounded-xl px-3.5">
                    {pendingLeaves.map((l) => (
                      <li
                        key={l.id}
                        className="py-2.5 flex items-start justify-between gap-3"
                      >
                        <div>
                          <p className="font-medium text-slate-900">
                            {l.name} ({l.days} day{l.days === 1 ? '' : 's'})
                          </p>
                          <p className="text-slate-500">
                            {l.from} to {l.to}
                            {l.reason ? ` — ${l.reason}` : ''}
                          </p>
                        </div>
                        <span className="font-mono text-[11px] text-amber-700 shrink-0">
                          {l.status}
                        </span>
                      </li>
                    ))}
                  </ul>
                )}
              </div>
            </ExpandableSection>

            <ExpandableSection
              title="Unread / Priority Notifications"
              count={notifications.length}
              icon={<Bell className="w-4 h-4" aria-hidden="true" />}
            >
              {notifications.length === 0 ? (
                <p className="text-xs text-slate-500">No unread priority notifications.</p>
              ) : (
                <ul className="divide-y divide-slate-200 bg-white border border-slate-200 rounded-xl px-3.5 text-xs">
                  {notifications.map((n) => (
                    <li key={n.id} className="py-2.5 space-y-0.5">
                      <div className="flex items-center justify-between gap-2">
                        <span className="font-medium text-slate-900">{n.title || n.type}</span>
                        <span className="text-[11px] uppercase font-mono text-slate-500">
                          {n.priority}
                        </span>
                      </div>
                      {n.body && <p className="text-slate-600">{n.body}</p>}
                      {n.project && <p className="text-[11px] text-slate-400">{n.project}</p>}
                    </li>
                  ))}
                </ul>
              )}
            </ExpandableSection>

            <ExpandableSection
              title="ERP Project Documents (Metadata)"
              count={erpDocuments.length}
              icon={<FileText className="w-4 h-4" aria-hidden="true" />}
            >
              {erpDocuments.length === 0 ? (
                <p className="text-xs text-slate-500">
                  No document metadata synced yet. Tap Sync Now to load workspace documents.
                </p>
              ) : (
                <ul className="divide-y divide-slate-200 bg-white border border-slate-200 rounded-xl px-3.5 text-xs">
                  {erpDocuments.slice(0, 50).map((doc) => (
                    <li
                      key={doc.id || `${doc.project}-${doc.name}-${doc.version}`}
                      className="py-2.5 flex flex-col sm:flex-row sm:items-center justify-between gap-1"
                    >
                      <div className="min-w-0">
                        <p className="font-semibold text-slate-900 truncate">{doc.name}</p>
                        <p className="text-slate-500">
                          {[doc.project, doc.category, doc.kind, doc.version, doc.status]
                            .filter(Boolean)
                            .join(' · ') || 'Document'}
                          {doc.note ? ` — ${doc.note}` : ''}
                        </p>
                      </div>
                      <span className="text-[11px] font-mono text-slate-500 tabular-nums shrink-0">
                        {doc.uploadedAt ? doc.uploadedAt.slice(0, 10) : ''}
                        {doc.createdByName ? ` · ${doc.createdByName}` : ''}
                      </span>
                    </li>
                  ))}
                </ul>
              )}
            </ExpandableSection>

            <ExpandableSection
              title="Issues & Completion Records"
              count={erpIssueRecords.length}
              icon={<ClipboardCheck className="w-4 h-4" aria-hidden="true" />}
            >
              {erpIssueRecords.length === 0 ? (
                <p className="text-xs text-slate-500">
                  No separate issue or completion records matched in ERP state.
                </p>
              ) : (
                <ul className="divide-y divide-slate-200 bg-white border border-slate-200 rounded-xl px-3.5 text-xs">
                  {erpIssueRecords.map((rec) => (
                    <li
                      key={rec.id || `${rec.reference}-${rec.date}`}
                      className="py-2.5 flex items-start justify-between gap-3"
                    >
                      <div className="min-w-0">
                        <p className="font-semibold text-slate-900">
                          {rec.reference ? `${rec.reference} · ` : ''}
                          {rec.kind}
                          {rec.project ? ` — ${rec.project}` : ''}
                        </p>
                        {rec.summary && <p className="text-slate-600">{rec.summary}</p>}
                        <p className="text-[11px] text-slate-400 tabular-nums">
                          {[rec.date, rec.reportedBy].filter(Boolean).join(' · ')}
                        </p>
                      </div>
                      <span className="font-mono text-[11px] text-[#C2410C] shrink-0">
                        {rec.status}
                      </span>
                    </li>
                  ))}
                </ul>
              )}
            </ExpandableSection>
            </>
            )}
          </section>
        </>
      )}
    </div>
  );
}
