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
  Database,
  FileText,
  FileWarning,
  Loader2,
  Lock,
  MessageSquare,
  Package,
  PackageX,
  Plus,
  RefreshCw,
  ShieldCheck,
  StickyNote,
  Timer,
  TrendingDown,
  Users,
} from 'lucide-react';
import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { supabase } from '../lib/supabase';
import type { AiChatAction } from '../lib/ai-actions';
import type { Site } from '../types/database';
import type {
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
  ErpEngineerDirective,
  ErpPmBriefing,
  ErpProcurementList,
  ErpRedFlag,
  ErpRedFlagSeverity,
  ErpSimonBrief,
  ErpSitePlan,
} from '../lib/jadan-erp';
import type { ErpActionItem, ErpActionPriority, ErpSnapshotRow } from '../lib/erp-server';

interface ErpInsightsTabProps {
  useSupabase: boolean;
  sites?: Site[];
  logDate?: string;
  onApplyActions?: (
    actions: AiChatAction[],
    options?: { targetDate?: string }
  ) => Promise<void> | void;
}

const CLIENT_SYNC_TIMEOUT_MS = 58_000;
const CLIENT_LOAD_TIMEOUT_MS = 12_000;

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
function SafeSummaryMarkdown({ markdown }: { markdown: string }) {
  const lines = markdown.split(/\r?\n/);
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

export function ErpInsightsTab({
  useSupabase,
  sites = [],
  logDate,
  onApplyActions,
}: ErpInsightsTabProps) {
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
  } | null>(null);
  const [actionErrorByFlag, setActionErrorByFlag] = useState<Record<string, string>>({});
  const [showAllSitePlans, setShowAllSitePlans] = useState(false);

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
        setErrorMessage(json.error || 'Could not load ERP snapshots.');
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

  const handleSyncNow = async () => {
    if (syncing) return;
    setSyncing(true);
    setErrorMessage(null);
    setWarningMessage(null);
    setSuccessMessage(null);

    const controller = new AbortController();
    const timer = window.setTimeout(() => controller.abort(), CLIENT_SYNC_TIMEOUT_MS);
    try {
      const headers = await buildAuthHeaders();
      const resp = await fetch('/api/erp/sync', {
        method: 'POST',
        headers,
        signal: controller.signal,
      });
      const json = (await resp.json().catch(() => ({}))) as {
        error?: string;
        schemaReady?: boolean;
        snapshot?: ErpSnapshotRow;
        aiWarning?: string;
        erpWarnings?: string[];
        crossCheckWarning?: string;
        modelUsed?: string;
        fallbackUsed?: boolean;
      };

      if (json.schemaReady === false) {
        setSchemaReady(false);
      }

      if (!resp.ok) {
        setErrorMessage(json.error || 'ERP sync failed. Please check server configuration.');
        return;
      }

      if (json.snapshot) {
        const saved = json.snapshot;
        setSchemaReady(true);
        setLatest(saved);
        setSelectedId(saved.id);
        setAddedKeys({});
        setHistory((prev) => [saved, ...prev.filter((row) => row.id !== saved.id)].slice(0, 20));
      }

      const warnings: string[] = [];
      if (json.aiWarning) warnings.push(`AI note: ${json.aiWarning}`);
      if (json.crossCheckWarning) warnings.push(json.crossCheckWarning);
      if (Array.isArray(json.erpWarnings) && json.erpWarnings.length > 0) {
        warnings.push(`Partial ERP endpoints: ${json.erpWarnings.join(', ')}`);
      }
      if (warnings.length > 0) {
        setWarningMessage(warnings.join(' · '));
      }
      setSuccessMessage('Synced fresh read-only snapshot from Jadan ERP.');
    } catch (err) {
      if (err instanceof Error && err.name === 'AbortError') {
        setErrorMessage('ERP sync timed out after 58s. Please try again in a moment.');
      } else {
        setErrorMessage('Network error while triggering ERP sync.');
      }
    } finally {
      window.clearTimeout(timer);
      setSyncing(false);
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
  const missingReports: ErpDigestMissingReport[] = digest?.missingTodayReports ?? [];
  const sevenDayTrends: ErpDigestProjectTrend[] = digest?.sevenDayTrends ?? [];
  const lastSiteReports: ErpDigestLastSiteReport[] = digest?.lastSiteReports ?? [];
  const redFlags: ErpRedFlag[] = pmBriefing?.redFlags ?? [];
  const sitePlans: ErpSitePlan[] = pmBriefing?.sitePlans ?? [];
  const engineerDirectives: ErpEngineerDirective[] = pmBriefing?.engineerDirectives ?? [];
  const simonBrief: ErpSimonBrief | null = pmBriefing?.simonBrief ?? null;
  const procurementList: ErpProcurementList | null = pmBriefing?.procurementList ?? null;
  const crossCheckFindings: ErpCrossCheckFinding[] = pmBriefing?.crossCheckFindings ?? [];
  const visibleSitePlans = showAllSitePlans ? sitePlans : sitePlans.slice(0, 6);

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
              disabled={syncing || loading}
              onClick={() => void handleSyncNow()}
              className="min-h-[44px] px-4 rounded-lg bg-[#EA580C] hover:bg-[#C2410C] disabled:opacity-60 text-white text-xs sm:text-sm font-semibold transition-colors inline-flex items-center gap-2 cursor-pointer whitespace-nowrap"
            >
              {syncing ? (
                <Loader2 className="w-4 h-4 animate-spin" aria-hidden="true" />
              ) : (
                <RefreshCw className="w-4 h-4" aria-hidden="true" />
              )}
              <span>{syncing ? 'Syncing ERP…' : 'Sync Now'}</span>
            </button>
          </div>
        </div>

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

      {/* Top KPI Strip (single-elevation hairline cards) */}
      <section className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-3">
        <div className="bg-white border border-slate-200 rounded-xl p-3.5 space-y-1">
          <div className="flex items-center justify-between text-slate-500">
            <span className="text-xs font-medium">Reports / Active</span>
            <FileText className="w-4 h-4" aria-hidden="true" />
          </div>
          <p className="text-2xl font-bold font-mono tabular-nums text-slate-900">
            {metrics.todayReportsCount}
            <span className="text-slate-400 font-normal text-base"> / </span>
            {metrics.activeProjects}
          </p>
        </div>

        <div className="bg-white border border-slate-200 rounded-xl p-3.5 space-y-1">
          <div className="flex items-center justify-between text-slate-500">
            <span className="text-xs font-medium">Missing DSRs</span>
            <FileWarning className="w-4 h-4" aria-hidden="true" />
          </div>
          <p
            className={`text-2xl font-bold font-mono tabular-nums ${
              missingReportsCount > 0 ? 'text-red-700' : 'text-emerald-700'
            }`}
          >
            {missingReportsCount}
          </p>
        </div>

        <div className="bg-white border border-slate-200 rounded-xl p-3.5 space-y-1">
          <div className="flex items-center justify-between text-slate-500">
            <span className="text-xs font-medium">Red Flags</span>
            <AlertTriangle className="w-4 h-4" aria-hidden="true" />
          </div>
          <p
            className={`text-2xl font-bold font-mono tabular-nums ${
              redFlags.length > 0 ? 'text-[#EA580C]' : 'text-slate-900'
            }`}
          >
            {redFlags.length}
          </p>
        </div>

        <div className="bg-white border border-slate-200 rounded-xl p-3.5 space-y-1">
          <div className="flex items-center justify-between text-slate-500">
            <span className="text-xs font-medium">Awaiting PM</span>
            <ClipboardCheck className="w-4 h-4" aria-hidden="true" />
          </div>
          <p
            className={`text-2xl font-bold font-mono tabular-nums ${
              metrics.awaitingPmCount > 0 ? 'text-[#EA580C]' : 'text-slate-900'
            }`}
          >
            {metrics.awaitingPmCount}
          </p>
        </div>

        <div className="bg-white border border-slate-200 rounded-xl p-3.5 space-y-1">
          <div className="flex items-center justify-between text-slate-500">
            <span className="text-xs font-medium">Low Stock</span>
            <PackageX className="w-4 h-4" aria-hidden="true" />
          </div>
          <p
            className={`text-2xl font-bold font-mono tabular-nums ${
              metrics.lowStockCount > 0 ? 'text-red-700' : 'text-slate-900'
            }`}
          >
            {metrics.lowStockCount}
          </p>
        </div>

        <div className="bg-white border border-slate-200 rounded-xl p-3.5 space-y-1">
          <div className="flex items-center justify-between text-slate-500">
            <span className="text-xs font-medium">Transfers / Verify</span>
            <ArrowLeftRight className="w-4 h-4" aria-hidden="true" />
          </div>
          <p className="text-2xl font-bold font-mono tabular-nums text-slate-900">
            {metrics.transfersWaiting}
            <span className="text-slate-400 font-normal text-base"> / </span>
            {metrics.pendingVerificationsCount}
          </p>
        </div>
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
          {/* Missing Today's Reports (deterministic) */}
          {missingReports.length > 0 && (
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
          {(redFlags.length > 0 || crossCheckFindings.length > 0) && (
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
          {sitePlans.length > 0 && (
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
                  const flagAdapter = sitePlanToConvertibleFlag(plan);
                  const matchedSiteId = resolveFlagSiteId(flagAdapter);
                  const matchedSite = matchedSiteId ? siteById.get(matchedSiteId) : undefined;
                  const blockerKey = `${activeSnapshot.id}:${plan.id}:blocker`;
                  const timerKey = `${activeSnapshot.id}:${plan.id}:timer`;
                  const noteKey = `${activeSnapshot.id}:${plan.id}:note`;
                  const showPicker = pickerState?.flagId === plan.id;
                  const isStale =
                    plan.daysSinceLastReport !== null && plan.daysSinceLastReport >= 2;
                  const offerTimer = shouldOfferTimerForPlan(plan);

                  return (
                    <li key={plan.id} className="py-4 first:pt-0 last:pb-0 space-y-2.5">
                      <div className="space-y-1">
                        <div className="flex flex-col sm:flex-row sm:items-baseline justify-between gap-1">
                          <p className="text-xs text-slate-500 font-medium">
                            <span className="text-sm font-bold text-slate-900">{plan.project}</span>
                            {plan.engineer ? ` · ${plan.engineer}` : ''}
                            {plan.lastReportDate ? (
                              <>
                                {' · '}
                                <span
                                  className={`font-mono tabular-nums ${
                                    isStale ? 'text-red-700 font-semibold' : 'text-slate-600'
                                  }`}
                                >
                                  {plan.daysSinceLastReport === 0
                                    ? 'Today'
                                    : plan.daysSinceLastReport !== null
                                      ? `${plan.daysSinceLastReport}d ago (${plan.lastReportDate})`
                                      : plan.lastReportDate}
                                </span>
                              </>
                            ) : null}
                            {matchedSite ? ` · Linked: ${matchedSite.name}` : ''}
                          </p>
                          {plan.matchedSopCodes.length > 0 && (
                            <p className="text-[11px] font-mono font-semibold text-[#C2410C] shrink-0">
                              {plan.matchedSopCodes.join(' · ')}
                            </p>
                          )}
                        </div>
                        {plan.stageSummary && (
                          <p className="text-sm text-slate-800 leading-snug">{plan.stageSummary}</p>
                        )}
                      </div>

                      {plan.actionPlan.length > 0 && (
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
                      )}

                      {plan.engineerDirective && (
                        <p className="text-xs text-slate-700 leading-relaxed">
                          <span className="font-semibold text-slate-900">Directive:</span>{' '}
                          {plan.engineerDirective}
                        </p>
                      )}

                      {plan.nextChecks.length > 0 && (
                        <p className="text-xs text-slate-600 leading-relaxed">
                          <span className="font-semibold text-slate-800">QC checks:</span>{' '}
                          {plan.nextChecks.join(' · ')}
                        </p>
                      )}

                      {onApplyActions && (
                        <div className="flex flex-wrap items-center gap-2 pt-0.5">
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
                        </div>
                      )}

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
                                flagAdapter,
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
          {engineerDirectives.length > 0 && (
            <section className="space-y-3">
              <div className="flex items-center justify-between px-1">
                <h3 className="text-xs font-bold uppercase tracking-wider text-slate-500 flex items-center gap-1.5">
                  <Users className="w-3.5 h-3.5" aria-hidden="true" />
                  <span>Engineer Directives (WhatsApp Ready)</span>
                </h3>
                <span className="text-xs font-mono tabular-nums text-slate-500">
                  {engineerDirectives.length} engineer{engineerDirectives.length === 1 ? '' : 's'}
                </span>
              </div>

              <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
                {engineerDirectives.map((dir) => {
                  const copyId = `eng-${dir.engineer}`;
                  const isCopied = copiedKey === copyId;
                  return (
                    <article
                      key={dir.engineer}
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
                              Directives Today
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

          {/* Simon / CEO Brief & Procurement / Store Action List */}
          {(simonBrief || procurementList) && (
            <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
              {simonBrief && (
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

              {procurementList && (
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
            </div>
          )}

          {/* Executive Summary + Prioritized Actions */}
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

          {/* Expandable Verification Drill-Downs */}
          <section className="space-y-2.5">
            <h3 className="text-xs font-bold uppercase tracking-wider text-slate-500 px-1">
              Filtered ERP Details &amp; 7-Day Reports
            </h3>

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
          </section>
        </>
      )}
    </div>
  );
}
