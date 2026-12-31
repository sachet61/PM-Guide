import {
  AlertTriangle,
  ArrowLeftRight,
  Bell,
  Building2,
  CalendarClock,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  ClipboardCheck,
  Database,
  FileText,
  Loader2,
  Lock,
  PackageX,
  RefreshCw,
  ShieldCheck,
} from 'lucide-react';
import { useCallback, useEffect, useMemo, useState, type ReactNode } from 'react';
import { supabase } from '../lib/supabase';
import type {
  ErpCompactDigest,
  ErpDigestLowStockItem,
  ErpDigestNotification,
  ErpDigestRecord,
  ErpDigestReport,
  ErpDigestVerification,
  ErpDigestWeeklyReport,
  ErpDigestLeave,
} from '../lib/jadan-erp';
import type { ErpActionItem, ErpActionPriority, ErpSnapshotRow } from '../lib/erp-server';

interface ErpInsightsTabProps {
  useSupabase: boolean;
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

function priorityBadgeClass(priority: ErpActionPriority): string {
  switch (priority) {
    case 'Critical':
      return 'bg-red-50 text-red-800 border-red-200';
    case 'High':
      return 'bg-orange-50 text-orange-800 border-orange-200';
    case 'Medium':
      return 'bg-amber-50 text-amber-800 border-amber-200';
    default:
      return 'bg-slate-100 text-slate-700 border-slate-200';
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
          <span className="font-mono text-xs tabular-nums px-2 py-0.5 rounded-md bg-slate-100 text-slate-700 shrink-0">
            {count}
          </span>
        </span>
        {open ? (
          <ChevronUp className="w-4 h-4 text-slate-400 shrink-0" aria-hidden="true" />
        ) : (
          <ChevronDown className="w-4 h-4 text-slate-400 shrink-0" aria-hidden="true" />
        )}
      </button>
      {open && <div className="border-t border-slate-200 p-4 bg-slate-50/50">{children}</div>}
    </div>
  );
}

export function ErpInsightsTab({ useSupabase }: ErpInsightsTabProps) {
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
        setHistory((prev) => [saved, ...prev.filter((row) => row.id !== saved.id)].slice(0, 20));
      }

      const warnings: string[] = [];
      if (json.aiWarning) warnings.push(`AI note: ${json.aiWarning}`);
      if (Array.isArray(json.erpWarnings) && json.erpWarnings.length > 0) {
        warnings.push(`Partial ERP endpoints: ${json.erpWarnings.join(', ')}`);
      }
      if (warnings.length > 0) {
        setWarningMessage(warnings.join(' · '));
      }
      setSuccessMessage('Synced fresh read-only snapshot from Jadan ERP.');
    } catch (err) {
      if (err instanceof Error && err.name === 'AbortError') {
        setErrorMessage('ERP sync timed out after 55s. Please try again in a moment.');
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

  const lowStockItems: ErpDigestLowStockItem[] = digest?.lowStockMaterials ?? [];
  const awaitingRecords: ErpDigestRecord[] = digest?.awaitingPmRecords ?? [];
  const pendingVerifications: ErpDigestVerification[] = digest?.pendingVerifications ?? [];
  const sentBackWeekly: ErpDigestWeeklyReport[] = digest?.sentBackWeeklyReports ?? [];
  const pendingLeaves: ErpDigestLeave[] = digest?.pendingLeaves ?? [];
  const notifications: ErpDigestNotification[] = digest?.notifications ?? [];
  const flaggedReports: ErpDigestReport[] = (digest?.reports ?? []).filter(
    (r) => Boolean(r.problems) || r.requirementCount > 0
  );

  return (
    <div className="space-y-5">
      {/* Header Banner */}
      <section className="bg-[#0F172A] text-white rounded-2xl p-4 sm:p-5 space-y-4">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div className="space-y-1 min-w-0">
            <div className="flex items-center gap-2 flex-wrap">
              <h2 className="text-lg font-bold tracking-tight">
                Jadan ERP Daily Sync & Insights
              </h2>
              <span className="inline-flex items-center gap-1 text-[11px] font-medium px-2 py-0.5 rounded-md bg-white/10 text-slate-200 border border-white/15">
                <Lock className="w-3 h-3 text-[#FB923C]" aria-hidden="true" />
                Read-Only
              </span>
            </div>
            <p className="text-xs text-slate-300">
              {activeSnapshot
                ? `Snapshot ${activeSnapshot.snapshot_date} · Synced ${formatRelativeTime(activeSnapshot.created_at)}`
                : 'No Jadan ERP snapshot saved yet · Automated daily sync runs at 08:15 NPT'}
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2 shrink-0">
            {history.length > 1 && (
              <select
                aria-label="Select snapshot date"
                value={activeSnapshot?.id ?? ''}
                onChange={(e) => setSelectedId(e.target.value)}
                className="min-h-[40px] px-3 rounded-lg bg-white/10 border border-white/20 text-xs font-medium text-white focus:outline-none focus:ring-2 focus:ring-[#FB923C] cursor-pointer"
              >
                {history.map((row) => (
                  <option key={row.id} value={row.id} className="text-slate-900">
                    {row.snapshot_date} ({new Date(row.created_at).toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' })})
                  </option>
                ))}
              </select>
            )}
            <button
              type="button"
              disabled={syncing || loading}
              onClick={() => void handleSyncNow()}
              className="min-h-[40px] px-4 rounded-lg bg-[#EA580C] hover:bg-[#C2410C] disabled:opacity-60 text-white text-xs sm:text-sm font-semibold transition-colors inline-flex items-center gap-2 cursor-pointer whitespace-nowrap"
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

      {/* Top KPI Cards */}
      <section className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-3">
        <div className="bg-white border border-slate-200 rounded-xl p-3.5 space-y-1">
          <div className="flex items-center justify-between text-slate-500">
            <span className="text-xs font-medium">Active Projects</span>
            <Building2 className="w-4 h-4" aria-hidden="true" />
          </div>
          <p className="text-2xl font-bold font-mono tabular-nums text-slate-900">
            {metrics.activeProjects}
          </p>
        </div>

        <div className="bg-white border border-slate-200 rounded-xl p-3.5 space-y-1">
          <div className="flex items-center justify-between text-slate-500">
            <span className="text-xs font-medium">Daily Reports</span>
            <FileText className="w-4 h-4" aria-hidden="true" />
          </div>
          <p className="text-2xl font-bold font-mono tabular-nums text-slate-900">
            {metrics.todayReportsCount}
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
            <span className="text-xs font-medium">Low-Stock Items</span>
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
            <span className="text-xs font-medium">Transfers Waiting</span>
            <ArrowLeftRight className="w-4 h-4" aria-hidden="true" />
          </div>
          <p className="text-2xl font-bold font-mono tabular-nums text-slate-900">
            {metrics.transfersWaiting}
          </p>
        </div>

        <div className="bg-white border border-slate-200 rounded-xl p-3.5 space-y-1">
          <div className="flex items-center justify-between text-slate-500">
            <span className="text-xs font-medium">Verify / Leave</span>
            <ShieldCheck className="w-4 h-4" aria-hidden="true" />
          </div>
          <p className="text-2xl font-bold font-mono tabular-nums text-slate-900">
            {metrics.pendingVerificationsCount}
            <span className="text-slate-400 font-normal text-base"> / </span>
            {metrics.pendingLeaveCount}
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
              Tap <strong>Sync Now</strong> to authenticate against Jadan Software in read-only mode, fetch today&apos;s filtered operational digest, and generate your executive summary.
            </p>
          </div>
        </div>
      ) : (
        <>
          {/* Executive Summary + Action Items */}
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
                <ul className="space-y-2.5">
                  {actionItems.map((item, idx) => (
                    <li
                      key={`${item.category}-${item.project}-${idx}`}
                      className="rounded-xl border border-slate-200 p-3 bg-slate-50/40 space-y-1"
                    >
                      <div className="flex items-center justify-between gap-2 flex-wrap">
                        <div className="flex items-center gap-1.5 min-w-0 flex-wrap">
                          <span
                            className={`text-[10px] font-bold uppercase tracking-wide px-1.5 py-0.5 rounded border ${priorityBadgeClass(
                              item.priority
                            )}`}
                          >
                            {item.priority}
                          </span>
                          <span className="text-[11px] font-semibold text-slate-600">
                            {item.project || 'General'}
                          </span>
                        </div>
                        <span className="text-[11px] text-slate-500 font-medium">
                          {item.category}
                        </span>
                      </div>
                      <p className="text-sm font-semibold text-slate-900 leading-snug">
                        {item.title}
                      </p>
                      {item.detail && (
                        <p className="text-xs text-slate-600 leading-relaxed">{item.detail}</p>
                      )}
                      {item.owner && (
                        <p className="text-[11px] text-slate-500">Owner: {item.owner}</p>
                      )}
                    </li>
                  ))}
                </ul>
              )}
            </section>
          </div>

          {/* Expandable Operational Detail Sections */}
          <section className="space-y-2.5">
            <h3 className="text-xs font-bold uppercase tracking-wider text-slate-500 px-1">
              Filtered ERP Details
            </h3>

            <ExpandableSection
              title="Low-Stock Materials & Transfers"
              count={lowStockItems.length}
              icon={<PackageX className="w-4 h-4" aria-hidden="true" />}
              defaultOpen={lowStockItems.length > 0}
            >
              <div className="space-y-3">
                <p className="text-xs text-slate-600 tabular-nums">
                  Transfers waiting: <strong>{digest?.transfersWaiting ?? 0}</strong>
                  {digest?.stockAsOf ? ` · Stock as of ${digest.stockAsOf}` : ''}
                </p>
                {lowStockItems.length === 0 ? (
                  <p className="text-xs text-slate-500">All tracked materials are above minimum levels.</p>
                ) : (
                  <div className="overflow-x-auto">
                    <table className="w-full text-left text-xs border-collapse">
                      <thead>
                        <tr className="border-b border-slate-200 text-slate-500">
                          <th className="py-2 pr-3 font-semibold">Material</th>
                          <th className="py-2 pr-3 font-semibold">Total</th>
                          <th className="py-2 pr-3 font-semibold">Min</th>
                          <th className="py-2 font-semibold">Sites</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-200">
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
                              {m.affectedSites.length > 0 ? m.affectedSites.join(', ') : `${m.siteCount} site(s)`}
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
                <ul className="space-y-2">
                  {awaitingRecords.map((rec) => (
                    <li
                      key={rec.id || rec.reference}
                      className="rounded-lg bg-white border border-slate-200 p-3 text-xs space-y-1"
                    >
                      <div className="flex items-center justify-between gap-2 flex-wrap">
                        <span className="font-semibold text-slate-900">
                          {rec.reference || 'Record'} · {rec.project || 'General'}
                        </span>
                        <span className="font-mono text-[11px] text-slate-500">
                          {rec.status} {rec.date ? `· ${rec.date}` : ''}
                        </span>
                      </div>
                      {rec.approvalReason && (
                        <p className="text-slate-700">{rec.approvalReason}</p>
                      )}
                      {rec.lineSummary && (
                        <p className="text-slate-500">{rec.lineSummary}</p>
                      )}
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
                    {pendingVerifications.map((v) => (
                      <div
                        key={v.id}
                        className="rounded-lg bg-white border border-slate-200 p-2.5 text-xs flex items-start justify-between gap-3"
                      >
                        <div className="min-w-0">
                          <p className="font-medium text-slate-900">{v.summary || 'Verification item'}</p>
                          <p className="text-slate-500">
                            {v.project || 'General'} · {v.createdByName || 'Team'}
                          </p>
                        </div>
                        <span className="font-mono text-[11px] text-slate-500 shrink-0">
                          {v.date || v.status}
                        </span>
                      </div>
                    ))}
                  </div>
                )}

                {sentBackWeekly.length > 0 && (
                  <div className="space-y-1.5">
                    <p className="text-[11px] font-bold uppercase tracking-wide text-slate-500">
                      Sent-Back Weekly Reports ({sentBackWeekly.length})
                    </p>
                    {sentBackWeekly.map((w) => (
                      <div
                        key={w.id}
                        className="rounded-lg bg-white border border-slate-200 p-2.5 text-xs flex items-start justify-between gap-3"
                      >
                        <div className="min-w-0">
                          <p className="font-medium text-slate-900">{w.project || 'Project'}</p>
                          <p className="text-slate-500">
                            {w.engineer || 'Engineer'} · {w.start} → {w.end}
                          </p>
                        </div>
                        <span className="font-medium text-[#EA580C] shrink-0">{w.status}</span>
                      </div>
                    ))}
                  </div>
                )}

                {pendingVerifications.length === 0 && sentBackWeekly.length === 0 && (
                  <p className="text-xs text-slate-500">No pending verifications or sent-back weekly reports.</p>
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
                  <div className="rounded-lg bg-white border border-slate-200 p-3 flex flex-wrap items-center gap-4 tabular-nums">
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
                  <ul className="space-y-2">
                    {pendingLeaves.map((l) => (
                      <li
                        key={l.id}
                        className="rounded-lg bg-white border border-slate-200 p-2.5 flex items-start justify-between gap-3"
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
              title="Notifications & Flagged Daily Reports"
              count={notifications.length + flaggedReports.length}
              icon={<Bell className="w-4 h-4" aria-hidden="true" />}
            >
              <div className="space-y-3 text-xs">
                {flaggedReports.length > 0 && (
                  <div className="space-y-1.5">
                    <p className="text-[11px] font-bold uppercase tracking-wide text-slate-500">
                      Reports with Problems / Requirements ({flaggedReports.length})
                    </p>
                    {flaggedReports.map((rep) => (
                      <div
                        key={rep.id || `${rep.project}-${rep.date}`}
                        className="rounded-lg bg-white border border-slate-200 p-2.5 space-y-0.5"
                      >
                        <p className="font-semibold text-slate-900">
                          {rep.project || 'Site'} · {rep.date}
                        </p>
                        {rep.problems && <p className="text-red-700">Problem: {rep.problems}</p>}
                        {rep.decisions && <p className="text-slate-600">Decision: {rep.decisions}</p>}
                        {rep.requirementCount > 0 && (
                          <p className="text-slate-500">
                            {rep.requirementCount} requirement row(s)
                          </p>
                        )}
                      </div>
                    ))}
                  </div>
                )}

                {notifications.length > 0 && (
                  <div className="space-y-1.5">
                    <p className="text-[11px] font-bold uppercase tracking-wide text-slate-500">
                      Unread / Priority Notifications ({notifications.length})
                    </p>
                    {notifications.map((n) => (
                      <div
                        key={n.id}
                        className="rounded-lg bg-white border border-slate-200 p-2.5 space-y-0.5"
                      >
                        <div className="flex items-center justify-between gap-2">
                          <span className="font-medium text-slate-900">{n.title || n.type}</span>
                          <span className="text-[11px] uppercase font-mono text-slate-500">
                            {n.priority}
                          </span>
                        </div>
                        {n.body && <p className="text-slate-600">{n.body}</p>}
                        {n.project && <p className="text-[11px] text-slate-400">{n.project}</p>}
                      </div>
                    ))}
                  </div>
                )}

                {flaggedReports.length === 0 && notifications.length === 0 && (
                  <p className="text-slate-500">No flagged reports or unread priority notifications.</p>
                )}
              </div>
            </ExpandableSection>
          </section>
        </>
      )}
    </div>
  );
}
