import {
  AlertTriangle,
  Archive,
  Check,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Clock,
  Copy,
  Database,
  Loader2,
  RefreshCw,
  Trash2,
} from 'lucide-react';
import { useCallback, useEffect, useState } from 'react';
import {
  buildAiWorkspaceSnapshot,
  sanitizeAiActions,
  type AiChatAction,
} from '../lib/ai-actions';
import {
  DEFAULT_APP_SETTINGS,
  SETTINGS_DEDUPE_KEY,
  SETTINGS_LOCAL_KEY,
  WA_SUMMARY_DRAFT_DEDUPE_KEY,
  sanitizeAppSettings,
  sanitizeWhatsappDailySummaryDraft,
  type AppSettings,
  type WhatsappDailySummaryDraft,
} from '../lib/app-settings';
import { formatDateShort } from '../lib/domain-utils';
import { supabase } from '../lib/supabase';
import {
  extractManagedContextBlock,
  formatDateInTimeZone,
  isSelfWhatsappSender,
  matchWhatsappContact,
  shiftIsoDate,
  stripSelfWhatsappPrefix,
  upsertManagedContextBlock,
} from '../lib/whatsapp-context';
import type { WhatsappInboxItem, WorkspaceData } from '../types/database';

interface WhatsappInboxPanelProps {
  logDate: string;
  useSupabase: boolean;
  workspace: WorkspaceData;
  onApplyActions: (
    actions: AiChatAction[],
    options?: { targetDate?: string }
  ) => Promise<void>;
  onSaveSummary?: (
    targetDate: string,
    payload: {
      general_log: string;
      ceo_simon_sync_notes: string;
      tomorrow_priorities: string;
    }
  ) => Promise<void>;
  onPendingCountChange?: (count: number) => void;
}

function formatRelativeTime(iso: string): string {
  const ms = Date.parse(iso);
  if (Number.isNaN(ms)) return '';
  const diffMin = Math.floor((Date.now() - ms) / 60_000);
  if (diffMin < 1) return 'just now';
  if (diffMin < 60) return `${diffMin}m ago`;
  const diffHr = Math.floor(diffMin / 60);
  if (diffHr < 24) return `${diffHr}h ago`;
  return new Date(ms).toLocaleDateString('en-GB', { day: 'numeric', month: 'short' });
}

export function WhatsappInboxPanel({
  logDate,
  useSupabase,
  workspace,
  onApplyActions,
  onSaveSummary,
  onPendingCountChange,
}: WhatsappInboxPanelProps) {
  const [items, setItems] = useState<WhatsappInboxItem[]>([]);
  const [loading, setLoading] = useState(false);
  const [processing, setProcessing] = useState(false);
  const [statusMessage, setStatusMessage] = useState<string | null>(null);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [copiedKey, setCopiedKey] = useState<string | null>(null);
  const [guideOpen, setGuideOpen] = useState(false);
  const [dailyRecap, setDailyRecap] = useState('');
  const [nextDayBrief, setNextDayBrief] = useState('');
  const [summaryDraft, setSummaryDraft] = useState<WhatsappDailySummaryDraft | null>(null);
  const [draftBusy, setDraftBusy] = useState(false);
  const [appSettings, setAppSettings] = useState<AppSettings>(() => {
    try {
      const raw = window.localStorage.getItem(SETTINGS_LOCAL_KEY);
      return raw ? sanitizeAppSettings(JSON.parse(raw), DEFAULT_APP_SETTINGS) : DEFAULT_APP_SETTINGS;
    } catch {
      return DEFAULT_APP_SETTINGS;
    }
  });
  const [savingSelfToggle, setSavingSelfToggle] = useState(false);
  const [expandedPendingIds, setExpandedPendingIds] = useState<Record<string, boolean>>({});
  const [actionsOnly, setActionsOnly] = useState<boolean>(() => {
    try {
      const saved = window.localStorage.getItem('jcg-pm-command:wa-actions-only:v1');
      return saved === null ? true : saved === 'true';
    } catch {
      return true;
    }
  });
  const [bulkBusy, setBulkBusy] = useState(false);
  const [archivedOpen, setArchivedOpen] = useState(false);
  const [loadingArchived, setLoadingArchived] = useState(false);
  const [archivedItems, setArchivedItems] = useState<WhatsappInboxItem[]>([]);
  const [confirmClearArchived, setConfirmClearArchived] = useState(false);
  const [clearingArchived, setClearingArchived] = useState(false);
  const [targetDateOverrides, setTargetDateOverrides] = useState<Record<string, string>>({});
  const [ragStatus, setRagStatus] = useState<{
    checked: boolean;
    schemaReady: boolean;
    totalChunks: number;
  }>({ checked: false, schemaReady: false, totalChunks: 0 });
  const [ragSyncing, setRagSyncing] = useState(false);

  const togglePendingExpand = (id: string) => {
    setExpandedPendingIds((prev) => ({ ...prev, [id]: !prev[id] }));
  };

  const setActionsOnlyMode = (only: boolean) => {
    setActionsOnly(only);
    try {
      window.localStorage.setItem('jcg-pm-command:wa-actions-only:v1', String(only));
    } catch {
      // ignore storage errors
    }
  };

  const ingestUrl =
    typeof window !== 'undefined'
      ? `${window.location.origin}/api/ai/whatsapp-ingest`
      : 'https://your-app.vercel.app/api/ai/whatsapp-ingest';

  const processUrl =
    typeof window !== 'undefined'
      ? `${window.location.origin}/api/ai/whatsapp-process`
      : 'https://your-app.vercel.app/api/ai/whatsapp-process';

  const macroBodyTemplate = JSON.stringify(
    {
      sender: '[not_title]',
      groupName: '[not_sub_text]',
      text: '[notification]',
      bigText: '[not_text_big]',
      textLines: '[not_text_lines]',
    },
    null,
    2
  );

  const macroSelfBodyTemplate = JSON.stringify(
    {
      direction: 'sent',
      sender: '[not_title]',
      groupName: '[not_sub_text]',
      text: '[notification]',
      bigText: '[not_text_big]',
      textLines: '[not_text_lines]',
    },
    null,
    2
  );

  const computeBadgeCount = useCallback(
    (rows: WhatsappInboxItem[]) => {
      const snap = buildAiWorkspaceSnapshot(workspace, logDate);
      return rows.reduce((count, r) => {
        if (r.status === 'Pending') return count + 1;
        if (r.status === 'Processed') {
          const valid = sanitizeAiActions(r.ai_actions_json, snap);
          return valid.length > 0 ? count + 1 : count;
        }
        return count;
      }, 0);
    },
    [workspace, logDate]
  );

  const loadInbox = useCallback(async () => {
    if (!useSupabase || !supabase) {
      setItems([]);
      setDailyRecap('');
      setNextDayBrief('');
      setSummaryDraft(null);
      onPendingCountChange?.(0);
      return;
    }
    setLoading(true);
    setErrorMessage(null);
    try {
      const [inboxRes, summaryRes, draftRes] = await Promise.all([
        supabase
          .from('whatsapp_inbox')
          .select('*')
          .in('status', ['Pending', 'Processed'])
          .order('received_at', { ascending: false })
          .limit(60),
        supabase
          .from('pm_daily_summaries')
          .select('general_log, tomorrow_priorities')
          .eq('log_date', logDate)
          .maybeSingle(),
        supabase
          .from('whatsapp_inbox')
          .select('ai_actions_json')
          .eq('dedupe_key', WA_SUMMARY_DRAFT_DEDUPE_KEY)
          .maybeSingle(),
      ]);
      if (inboxRes.error) {
        throw new Error(inboxRes.error.message);
      }
      const rows = (inboxRes.data ?? []) as WhatsappInboxItem[];
      setItems(rows);
      onPendingCountChange?.(computeBadgeCount(rows));

      const summaryRow = summaryRes.data as {
        general_log?: string | null;
        tomorrow_priorities?: string | null;
      } | null;
      setDailyRecap(extractManagedContextBlock(summaryRow?.general_log));
      setNextDayBrief(extractManagedContextBlock(summaryRow?.tomorrow_priorities));

      const rawDraft = (draftRes.data as { ai_actions_json?: unknown } | null)?.ai_actions_json;
      setSummaryDraft(sanitizeWhatsappDailySummaryDraft(rawDraft));
    } catch (err) {
      setErrorMessage(
        err instanceof Error
          ? err.message
          : 'Unable to load WhatsApp inbox. Ensure supabase/schema.sql has been run.'
      );
    } finally {
      setLoading(false);
    }
  }, [useSupabase, logDate, onPendingCountChange, computeBadgeCount]);

  const loadArchived = useCallback(async () => {
    if (!useSupabase || !supabase) return;
    setLoadingArchived(true);
    try {
      const { data, error } = await supabase
        .from('whatsapp_inbox')
        .select('*')
        .eq('status', 'Applied')
        .neq('dedupe_key', SETTINGS_DEDUPE_KEY)
        .neq('dedupe_key', WA_SUMMARY_DRAFT_DEDUPE_KEY)
        .order('processed_at', { ascending: false })
        .limit(30);
      if (error) throw new Error(error.message);
      setArchivedItems((data ?? []) as WhatsappInboxItem[]);
    } catch (err) {
      setErrorMessage(
        err instanceof Error ? err.message : 'Unable to load archived WhatsApp history.'
      );
    } finally {
      setLoadingArchived(false);
    }
  }, [useSupabase]);

  useEffect(() => {
    void loadInbox();
  }, [loadInbox]);

  useEffect(() => {
    if (!useSupabase || !supabase) return;
    let cancelled = false;
    (async () => {
      try {
        const { data: sessionData } = await supabase.auth.getSession();
        const token = sessionData.session?.access_token;
        const res = await fetch('/api/ai/settings', {
          headers: token ? { Authorization: `Bearer ${token}` } : {},
        });
        if (!res.ok) return;
        const json = (await res.json().catch(() => ({}))) as { settings?: unknown };
        if (cancelled) return;
        const clean = sanitizeAppSettings(json.settings, DEFAULT_APP_SETTINGS);
        setAppSettings(clean);
        try {
          window.localStorage.setItem(SETTINGS_LOCAL_KEY, JSON.stringify(clean));
        } catch {
          // ignore
        }
      } catch {
        // keep cached value
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [useSupabase]);

  const loadRagStatus = useCallback(async () => {
    if (!useSupabase || !supabase) return;
    try {
      const { data: sessionData } = await supabase.auth.getSession();
      const token = sessionData.session?.access_token;
      if (!token) return;
      const res = await fetch('/api/ai/rag-sync', {
        headers: { Authorization: `Bearer ${token}` },
      });
      if (!res.ok) return;
      const json = (await res.json().catch(() => ({}))) as {
        schemaReady?: boolean;
        totalChunks?: number;
      };
      setRagStatus({
        checked: true,
        schemaReady: Boolean(json.schemaReady),
        totalChunks: typeof json.totalChunks === 'number' ? json.totalChunks : 0,
      });
    } catch {
      // ignore non-critical status fetch error
    }
  }, [useSupabase]);

  useEffect(() => {
    void loadRagStatus();
  }, [loadRagStatus]);

  const handleRagSync = async () => {
    if (!useSupabase || !supabase || ragSyncing) return;
    setRagSyncing(true);
    setErrorMessage(null);
    setStatusMessage(null);
    const controller = new AbortController();
    const timer = window.setTimeout(() => controller.abort(), 55_000);
    try {
      const { data: sessionData } = await supabase.auth.getSession();
      const token = sessionData.session?.access_token;
      const headers: Record<string, string> = {};
      if (token) headers.Authorization = `Bearer ${token}`;
      const res = await fetch('/api/ai/rag-sync', {
        method: 'POST',
        headers,
        signal: controller.signal,
      });
      const data = (await res.json().catch(() => ({}))) as {
        schemaReady?: boolean;
        indexedNow?: number;
        totalIndexed?: number;
        remainingEstimate?: number;
        note?: string;
        embedWarning?: string;
        error?: string;
      };
      if (!res.ok) throw new Error(data.error || 'Could not index RAG history.');
      if (!data.schemaReady) {
        setRagStatus({ checked: true, schemaReady: false, totalChunks: 0 });
        setStatusMessage(data.note || 'Run Phase 3 SQL migration in Supabase first.');
        return;
      }
      const total = typeof data.totalIndexed === 'number' ? data.totalIndexed : 0;
      const now = typeof data.indexedNow === 'number' ? data.indexedNow : 0;
      const rem = typeof data.remainingEstimate === 'number' ? data.remainingEstimate : 0;
      setRagStatus({ checked: true, schemaReady: true, totalChunks: total });
      const warningSuffix = data.embedWarning ? ` (${data.embedWarning})` : '';
      setStatusMessage(
        now === 0
          ? `RAG Memory up to date (${total} chunks indexed).`
          : `Indexed ${now} chunks (${total} total${rem > 0 ? `, ~${rem} remaining — tap again` : ''}).${warningSuffix}`
      );
    } catch (err) {
      setErrorMessage(
        err instanceof Error && err.name === 'AbortError'
          ? 'RAG sync timed out after 55s. Tap Sync again to continue indexing.'
          : err instanceof Error
            ? err.message
            : 'RAG sync failed.'
      );
    } finally {
      window.clearTimeout(timer);
      setRagSyncing(false);
    }
  };

  const handleToggleIncludeSelf = async (checked: boolean) => {
    const next = { ...appSettings, includeSelfMessages: checked };
    setAppSettings(next);
    try {
      window.localStorage.setItem(SETTINGS_LOCAL_KEY, JSON.stringify(next));
    } catch {
      // ignore
    }
    if (!useSupabase || !supabase) return;
    setSavingSelfToggle(true);
    try {
      const { data: sessionData } = await supabase.auth.getSession();
      const token = sessionData.session?.access_token;
      const headers: Record<string, string> = { 'Content-Type': 'application/json' };
      if (token) headers.Authorization = `Bearer ${token}`;
      const res = await fetch('/api/ai/settings', {
        method: 'PUT',
        headers,
        body: JSON.stringify(next),
      });
      if (!res.ok) throw new Error('Could not update setting.');
      setStatusMessage(
        checked
          ? 'Included your second WhatsApp in AI context.'
          : 'Paused your second WhatsApp from AI context.'
      );
    } catch {
      setErrorMessage('Could not sync "Include My WhatsApp" setting to server.');
    } finally {
      setSavingSelfToggle(false);
    }
  };

  const handleCopy = async (key: string, value: string) => {
    try {
      await navigator.clipboard.writeText(value);
      setCopiedKey(key);
      window.setTimeout(() => {
        setCopiedKey((prev) => (prev === key ? null : prev));
      }, 2000);
    } catch {
      setStatusMessage('Copy failed — please select and copy manually.');
    }
  };

  const handleRunBatch = async () => {
    if (!useSupabase || !supabase || processing) return;
    setProcessing(true);
    setErrorMessage(null);
    setStatusMessage(null);
    const controller = new AbortController();
    const timer = window.setTimeout(() => controller.abort(), 58_000);
    try {
      const { data: sessionData } = await supabase.auth.getSession();
      const token = sessionData.session?.access_token;
      const headers: Record<string, string> = {};
      if (token) headers.Authorization = `Bearer ${token}`;

      const res = await fetch('/api/ai/whatsapp-process', {
        method: 'POST',
        headers,
        signal: controller.signal,
      });

      const data = (await res.json().catch(() => ({}))) as {
        processed?: number;
        archivedInfoCount?: number;
        actionableCount?: number;
        remainingPending?: number;
        contextMessagesRead?: number;
        dailyContextUpdated?: boolean;
        dailyContextDraftSaved?: boolean;
        cooldownActive?: boolean;
        waitSeconds?: number;
        reason?: string;
        error?: string;
        model?: string;
      };

      if (res.status === 429 || data.cooldownActive) {
        const secs = data.waitSeconds ?? 60;
        const mins = Math.floor(secs / 60);
        const rem = secs % 60;
        setStatusMessage(
          `Cooldown active to protect your rate limit. Next batch run in ${
            mins > 0 ? `${mins}m ${rem}s` : `${rem}s`
          }.`
        );
        return;
      }

      if (!res.ok) {
        throw new Error(data.error || 'Could not process WhatsApp batch.');
      }

      if ((data.processed ?? 0) > 0) {
        const ctxNote =
          (data.contextMessagesRead ?? 0) > 0
            ? ` using ${data.contextMessagesRead} stored msg${
                data.contextMessagesRead === 1 ? '' : 's'
              }`
            : '';
        const archiveNote =
          (data.archivedInfoCount ?? 0) > 0
            ? ` (${data.archivedInfoCount} info-only auto-archived)`
            : '';
        const remNote =
          (data.remainingPending ?? 0) > 0
            ? ` · ${data.remainingPending} still queued.`
            : '';
        const summaryNote = data.dailyContextDraftSaved
          ? ' Draft daily brief ready for review.'
          : data.dailyContextUpdated
            ? ' Daily brief updated.'
            : '';
        setStatusMessage(
          `Processed ${data.processed} message${data.processed === 1 ? '' : 's'}${ctxNote}${archiveNote}.${remNote}${summaryNote}`
        );
      } else {
        setStatusMessage(data.reason || 'No pending messages waiting.');
      }
      await loadInbox();
    } catch (err) {
      setErrorMessage(
        err instanceof Error && err.name === 'AbortError'
          ? 'Batch request timed out. Messages stay queued safely.'
          : err instanceof Error
            ? err.message
            : 'Unable to run batch right now.'
      );
    } finally {
      window.clearTimeout(timer);
      setProcessing(false);
    }
  };

  const handleApplyInboxItem = async (
    item: WhatsappInboxItem,
    actions: AiChatAction[],
    targetDate: string
  ) => {
    if (!supabase || busyId) return;
    setBusyId(item.id);
    setErrorMessage(null);
    try {
      if (actions.length > 0) {
        await onApplyActions(actions, { targetDate });
      }
      const { error } = await supabase
        .from('whatsapp_inbox')
        .update({ status: 'Applied' })
        .eq('id', item.id);
      if (error) throw new Error(error.message);
      setItems((prev) => {
        const next = prev.filter((r) => r.id !== item.id);
        onPendingCountChange?.(computeBadgeCount(next));
        return next;
      });
    } catch (err) {
      setErrorMessage(
        err instanceof Error ? err.message : 'Could not apply inbox item.'
      );
    } finally {
      setBusyId(null);
    }
  };

  const handleDismissItem = async (itemId: string) => {
    if (!supabase || busyId) return;
    setBusyId(itemId);
    setErrorMessage(null);
    try {
      const { error } = await supabase
        .from('whatsapp_inbox')
        .update({ status: 'Dismissed' })
        .eq('id', itemId);
      if (error) throw new Error(error.message);
      setItems((prev) => {
        const next = prev.filter((r) => r.id !== itemId);
        onPendingCountChange?.(computeBadgeCount(next));
        return next;
      });
    } catch (err) {
      setErrorMessage(
        err instanceof Error ? err.message : 'Could not dismiss inbox item.'
      );
    } finally {
      setBusyId(null);
    }
  };

  const handleDeleteArchivedItem = async (itemId: string) => {
    if (!supabase || busyId) return;
    setBusyId(itemId);
    setErrorMessage(null);
    try {
      const { error } = await supabase
        .from('whatsapp_inbox')
        .delete()
        .eq('id', itemId)
        .neq('dedupe_key', SETTINGS_DEDUPE_KEY)
        .neq('dedupe_key', WA_SUMMARY_DRAFT_DEDUPE_KEY);
      if (error) throw new Error(error.message);
      setArchivedItems((prev) => prev.filter((r) => r.id !== itemId));
    } catch (err) {
      setErrorMessage(
        err instanceof Error ? err.message : 'Could not delete archived item.'
      );
    } finally {
      setBusyId(null);
    }
  };

  const handleAcceptSummaryDraft = async () => {
    if (!supabase || !summaryDraft || draftBusy) return;
    setDraftBusy(true);
    setErrorMessage(null);
    setStatusMessage(null);
    try {
      const targetDate = summaryDraft.logDate || logDate;
      const { data: existingRow, error: readErr } = await supabase
        .from('pm_daily_summaries')
        .select('general_log, ceo_simon_sync_notes, tomorrow_priorities')
        .eq('log_date', targetDate)
        .maybeSingle();
      if (readErr) throw new Error(readErr.message);

      const cur = existingRow as {
        general_log?: string | null;
        ceo_simon_sync_notes?: string | null;
        tomorrow_priorities?: string | null;
      } | null;

      const nextGeneralLog = summaryDraft.generalBlock
        ? upsertManagedContextBlock(cur?.general_log, summaryDraft.generalBlock)
        : (cur?.general_log ?? '');
      const nextTomorrowPriorities = summaryDraft.tomorrowBlock
        ? upsertManagedContextBlock(cur?.tomorrow_priorities, summaryDraft.tomorrowBlock)
        : (cur?.tomorrow_priorities ?? '');
      const nextPayload = {
        general_log: nextGeneralLog,
        ceo_simon_sync_notes: cur?.ceo_simon_sync_notes ?? '',
        tomorrow_priorities: nextTomorrowPriorities,
      };

      if (onSaveSummary) {
        await onSaveSummary(targetDate, nextPayload);
      } else {
        const { error: saveErr } = await supabase.from('pm_daily_summaries').upsert(
          {
            log_date: targetDate,
            ...nextPayload,
            updated_at: new Date().toISOString(),
          },
          { onConflict: 'log_date' }
        );
        if (saveErr) throw new Error(saveErr.message);
      }

      const { error: delErr } = await supabase
        .from('whatsapp_inbox')
        .delete()
        .eq('dedupe_key', WA_SUMMARY_DRAFT_DEDUPE_KEY);
      if (delErr) throw new Error(delErr.message);

      setSummaryDraft(null);
      if (targetDate === logDate) {
        setDailyRecap(extractManagedContextBlock(nextGeneralLog));
        setNextDayBrief(extractManagedContextBlock(nextTomorrowPriorities));
      }
      setStatusMessage(`Accepted WhatsApp daily brief into ${formatDateShort(targetDate)}.`);
    } catch (err) {
      setErrorMessage(
        err instanceof Error ? err.message : 'Could not accept draft daily brief.'
      );
    } finally {
      setDraftBusy(false);
    }
  };

  const handleDismissSummaryDraft = async () => {
    if (!supabase || !summaryDraft || draftBusy) return;
    setDraftBusy(true);
    setErrorMessage(null);
    try {
      const { error } = await supabase
        .from('whatsapp_inbox')
        .delete()
        .eq('dedupe_key', WA_SUMMARY_DRAFT_DEDUPE_KEY);
      if (error) throw new Error(error.message);
      setSummaryDraft(null);
      setStatusMessage('Dismissed draft daily brief.');
    } catch (err) {
      setErrorMessage(
        err instanceof Error ? err.message : 'Could not dismiss draft daily brief.'
      );
    } finally {
      setDraftBusy(false);
    }
  };

  const handleClearArchivedHistory = async () => {
    if (!supabase || clearingArchived) return;
    setClearingArchived(true);
    setErrorMessage(null);
    try {
      const { error } = await supabase
        .from('whatsapp_inbox')
        .delete()
        .eq('status', 'Applied')
        .neq('dedupe_key', SETTINGS_DEDUPE_KEY)
        .neq('dedupe_key', WA_SUMMARY_DRAFT_DEDUPE_KEY);
      if (error) throw new Error(error.message);
      setArchivedItems([]);
      setConfirmClearArchived(false);
      setStatusMessage('Cleared reviewed & archived WhatsApp history.');
    } catch (err) {
      setErrorMessage(
        err instanceof Error ? err.message : 'Could not clear archived history.'
      );
    } finally {
      setClearingArchived(false);
    }
  };

  const handleBulkArchiveIds = async (ids: string[], label: string) => {
    if (!supabase || bulkBusy || ids.length === 0) return;
    setBulkBusy(true);
    setErrorMessage(null);
    try {
      const { error } = await supabase
        .from('whatsapp_inbox')
        .update({ status: 'Applied' })
        .in('id', ids);
      if (error) throw new Error(error.message);
      const idSet = new Set(ids);
      setItems((prev) => {
        const next = prev.filter((r) => !idSet.has(r.id));
        onPendingCountChange?.(computeBadgeCount(next));
        return next;
      });
      setStatusMessage(`${label} (${ids.length} archived to Reviewed & kept in AI context).`);
      if (archivedOpen) {
        void loadArchived();
      }
    } catch (err) {
      setErrorMessage(
        err instanceof Error ? err.message : 'Could not archive selected inbox items.'
      );
    } finally {
      setBulkBusy(false);
    }
  };

  const processedItems = items.filter((i) => i.status === 'Processed');
  const pendingItems = items.filter((i) => i.status === 'Pending');
  const snapshot = buildAiWorkspaceSnapshot(workspace, logDate);
  const processedEntries = processedItems.map((item) => ({
    item,
    validActions: sanitizeAiActions(item.ai_actions_json, snapshot),
  }));
  const actionableEntries = processedEntries.filter((e) => e.validActions.length > 0);
  const infoOnlyEntries = processedEntries.filter((e) => e.validActions.length === 0);
  const visibleEntries = actionsOnly ? actionableEntries : processedEntries;

  return (
    <div className="flex-1 overflow-y-auto px-4 py-4 space-y-4 bg-[#F4F6F8]">
      {/* Batch Controls & Rate-Limit Info */}
      <div className="bg-white border border-slate-200 rounded-2xl p-3.5 space-y-3">
        <div className="flex items-start justify-between gap-3">
          <div className="min-w-0">
            <p className="text-xs font-semibold text-slate-900">
              Scheduled AI Batching
            </p>
            <p className="text-[11px] text-slate-500 mt-0.5 leading-snug">
              Every message is stored. Each run processes up to 10 msgs (Lite) or 6 msgs
              (Flash / Helium / Hydrogen) with 36h + RAG context.
            </p>
          </div>
          <button
            type="button"
            disabled={!useSupabase || loading}
            onClick={() => void loadInbox()}
            aria-label="Refresh WhatsApp inbox"
            className="min-w-[40px] min-h-[40px] rounded-lg border border-slate-200 text-slate-600 hover:bg-slate-50 disabled:opacity-40 inline-flex items-center justify-center shrink-0 cursor-pointer"
          >
            <RefreshCw
              className={`w-4 h-4 ${loading ? 'animate-spin' : ''}`}
              aria-hidden="true"
            />
          </button>
        </div>

        <label className="flex items-center gap-2.5 pt-2 border-t border-slate-100 text-xs text-slate-700 cursor-pointer select-none min-h-[36px]">
          <input
            type="checkbox"
            checked={appSettings.includeSelfMessages}
            disabled={savingSelfToggle}
            onChange={(e) => void handleToggleIncludeSelf(e.target.checked)}
            className="w-4 h-4 rounded border-slate-300 text-[#EA580C] accent-[#EA580C] shrink-0 cursor-pointer"
          />
          <span className="leading-snug">
            Include my WhatsApp messages{' '}
            <span className="text-slate-500">(Me / Sachet &amp; 2nd WhatsApp)</span>
          </span>
        </label>

        {useSupabase &&
          (!appSettings.ingestEnabled ||
            appSettings.onlyAllowedContacts ||
            !appSettings.includeSelfMessages) && (
            <div className="text-[11px] text-amber-900 bg-amber-50 border border-amber-200 rounded-xl px-3 py-2 space-y-0.5 leading-snug">
              {!appSettings.ingestEnabled && (
                <p>
                  <strong>Ingest paused in Settings:</strong> MacroDroid requests return
                  HTTP 200 without queuing.
                </p>
              )}
              {appSettings.onlyAllowedContacts && (
                <p>
                  <strong>Only Allow Listed Names is ON:</strong> Senders/groups outside
                  Settings → WhatsApp Contacts &amp; Roles return HTTP 200 ignored.
                </p>
              )}
              {!appSettings.includeSelfMessages && (
                <p>
                  <strong>My messages paused:</strong> Messages from{' '}
                  <span className="font-mono">Me (PM)</span> (Sachet) or your 2nd WhatsApp
                  return HTTP 200 skipped.
                </p>
              )}
            </div>
          )}

        <div className="flex items-center justify-between gap-2 pt-2 border-t border-slate-100">
          <span className="text-xs text-slate-600 tabular-nums">
            {actionableEntries.length} actions · {infoOnlyEntries.length} info · {pendingItems.length} queued
          </span>
          <button
            type="button"
            disabled={!useSupabase || processing || pendingItems.length === 0}
            onClick={() => void handleRunBatch()}
            className="min-h-[38px] px-3.5 rounded-lg bg-[#0F172A] text-white text-xs font-semibold hover:bg-slate-800 disabled:bg-slate-200 disabled:text-slate-500 disabled:cursor-not-allowed transition-colors inline-flex items-center gap-1.5 cursor-pointer"
          >
            {processing ? (
              <>
                <Loader2 className="w-3.5 h-3.5 animate-spin" aria-hidden="true" />
                <span>Processing…</span>
              </>
            ) : (
              <>
                <Clock className="w-3.5 h-3.5 text-[#FB923C]" aria-hidden="true" />
                <span>Run Batch Now</span>
              </>
            )}
          </button>
        </div>

        {statusMessage && (
          <p className="text-xs text-slate-700 bg-slate-50 border border-slate-200 rounded-lg px-3 py-2">
            {statusMessage}
          </p>
        )}

        {errorMessage && (
          <p
            role="alert"
            className="text-xs text-red-800 bg-red-50 border border-red-200 rounded-lg px-3 py-2"
          >
            {errorMessage}
          </p>
        )}
      </div>

      {/* Cloud Sync Required Notice */}
      {!useSupabase && (
        <div className="bg-amber-50 border border-amber-200 rounded-2xl p-3.5 text-xs text-amber-900 leading-relaxed">
          Sign in with Supabase cloud sync to receive and review background WhatsApp
          notifications from MacroDroid. Your manual AI Chat still works here right now.
        </div>
      )}

      {/* Pending Queue (always visible right at the top when messages arrive) */}
      {useSupabase && pendingItems.length > 0 && (
        <div className="space-y-2">
          <p className="text-[11px] font-semibold uppercase tracking-wider text-slate-500 px-1">
            Queued for Next Interval ({pendingItems.length})
          </p>
          <div className="bg-white border border-slate-200 rounded-2xl divide-y divide-slate-100">
            {pendingItems.map((item) => {
              const matched = matchWhatsappContact(
                {
                  sender: item.sender,
                  groupName: item.group_name,
                  messageText: item.message_text,
                },
                appSettings.whatsappContacts
              );
              const isSelfRow =
                isSelfWhatsappSender(item.sender) || matched?.role === 'Me (PM)';
              const isExpanded = Boolean(expandedPendingIds[item.id]);
              return (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => togglePendingExpand(item.id)}
                  aria-expanded={isExpanded}
                  className="w-full text-left px-3.5 py-2.5 flex items-start justify-between gap-2 hover:bg-slate-50 cursor-pointer"
                >
                  <div className="min-w-0 flex-1">
                    <p className="text-xs font-semibold text-slate-800 truncate">
                      {isSelfRow && (
                        <span className="text-[#C2410C] font-bold mr-1.5">You ·</span>
                      )}
                      {item.group_name ||
                        matched?.displayName ||
                        stripSelfWhatsappPrefix(item.sender) ||
                        'WhatsApp Message'}
                      {matched && (
                        <span className="ml-1.5 font-normal text-[11px] text-slate-500">
                          {matched.role}
                        </span>
                      )}
                    </p>
                    <p
                      className={`text-[11px] text-slate-500 mt-0.5 ${
                        isExpanded ? 'whitespace-pre-wrap break-words leading-relaxed' : 'truncate'
                      }`}
                    >
                      {item.message_text}
                    </p>
                  </div>
                  <div className="flex flex-col items-end gap-0.5 shrink-0">
                    <span className="text-[11px] text-slate-400 tabular-nums">
                      {formatRelativeTime(item.received_at)}
                    </span>
                    <span className="text-[10px] font-medium text-[#C2410C]">
                      {isExpanded ? 'Collapse' : 'Expand'}
                    </span>
                  </div>
                </button>
              );
            })}
          </div>
        </div>
      )}

      {/* Draft Daily Brief (Awaiting PM Review — never auto-written) */}
      {useSupabase && summaryDraft && (
        <div className="bg-amber-50/70 border border-amber-300 rounded-2xl p-3.5 space-y-2.5">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <p className="text-xs font-semibold text-slate-900">
                Draft Daily Brief · {formatDateShort(summaryDraft.logDate)}
              </p>
              <p className="text-[11px] text-amber-800">
                Awaiting review · generated {formatRelativeTime(summaryDraft.generatedAt) || 'recently'}
              </p>
            </div>
            <div className="flex items-center gap-1.5 shrink-0">
              <button
                type="button"
                disabled={draftBusy}
                onClick={() => void handleDismissSummaryDraft()}
                className="min-h-[32px] px-2.5 rounded-lg bg-white border border-slate-300 text-slate-700 text-[11px] font-semibold hover:bg-slate-50 disabled:opacity-50 cursor-pointer"
              >
                Dismiss
              </button>
              <button
                type="button"
                disabled={draftBusy}
                onClick={() => void handleAcceptSummaryDraft()}
                className="min-h-[32px] px-3 rounded-lg bg-[#0F172A] text-white text-[11px] font-semibold hover:bg-slate-800 disabled:opacity-50 inline-flex items-center gap-1 cursor-pointer"
              >
                {draftBusy ? (
                  <Loader2 className="w-3 h-3 animate-spin" aria-hidden="true" />
                ) : (
                  <Check className="w-3 h-3" aria-hidden="true" />
                )}
                <span>Accept to Daily Log</span>
              </button>
            </div>
          </div>
          {summaryDraft.generalBlock && (
            <div className="text-xs text-slate-800 bg-white border border-amber-200/80 rounded-xl px-3 py-2 whitespace-pre-wrap leading-relaxed">
              {summaryDraft.generalBlock}
            </div>
          )}
          {summaryDraft.tomorrowBlock && (
            <div className="text-xs text-slate-800 bg-white border border-orange-200/80 rounded-xl px-3 py-2 whitespace-pre-wrap leading-relaxed">
              {summaryDraft.tomorrowBlock}
            </div>
          )}
          <p className="text-[11px] text-slate-600">
            Accepting merges this draft into your Daily Summary &amp; Tomorrow&apos;s Priorities
            without overwriting your hand-typed notes.
          </p>
        </div>
      )}

      {/* Accepted Rolling Daily Context & Next-Day Brief */}
      {useSupabase && (dailyRecap || nextDayBrief) && (
        <div className="bg-white border border-slate-200 rounded-2xl p-3.5 space-y-2.5">
          <div className="flex items-center justify-between gap-2">
            <p className="text-xs font-semibold text-slate-900">
              Daily Context &amp; Next-Day Brief
            </p>
            <button
              type="button"
              onClick={() =>
                void handleCopy(
                  'daily-brief',
                  [dailyRecap, nextDayBrief].filter(Boolean).join('\n\n')
                )
              }
              className="min-h-[30px] px-2.5 rounded-lg bg-slate-100 text-slate-800 text-[11px] font-semibold hover:bg-slate-200 inline-flex items-center gap-1 shrink-0 cursor-pointer"
            >
              {copiedKey === 'daily-brief' ? (
                <>
                  <Check className="w-3 h-3 text-emerald-700" aria-hidden="true" />
                  <span>Copied</span>
                </>
              ) : (
                <>
                  <Copy className="w-3 h-3" aria-hidden="true" />
                  <span>Copy</span>
                </>
              )}
            </button>
          </div>
          {dailyRecap && (
            <div className="text-xs text-slate-700 bg-slate-50 border border-slate-100 rounded-xl px-3 py-2 whitespace-pre-wrap leading-relaxed">
              {dailyRecap}
            </div>
          )}
          {nextDayBrief && (
            <div className="text-xs text-slate-800 bg-orange-50/70 border border-orange-200/70 rounded-xl px-3 py-2 whitespace-pre-wrap leading-relaxed">
              {nextDayBrief}
            </div>
          )}
          <p className="text-[11px] text-slate-500">
            Accepted into your Routine tab&apos;s Daily Summary &amp; Tomorrow&apos;s Priorities
            without touching your manual notes.
          </p>
        </div>
      )}

      {/* Ready to Review (Processed) */}
      {useSupabase && processedItems.length > 0 && (
        <div className="space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2 px-0.5">
            <div
              role="group"
              aria-label="Filter processed inbox messages"
              className="inline-flex rounded-xl bg-white border border-slate-200 p-0.5"
            >
              <button
                type="button"
                onClick={() => setActionsOnlyMode(true)}
                className={`min-h-[32px] px-2.5 rounded-lg text-[11px] font-semibold transition-colors cursor-pointer ${
                  actionsOnly
                    ? 'bg-[#0F172A] text-white'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                Actions Only ({actionableEntries.length})
              </button>
              <button
                type="button"
                onClick={() => setActionsOnlyMode(false)}
                className={`min-h-[32px] px-2.5 rounded-lg text-[11px] font-semibold transition-colors cursor-pointer ${
                  !actionsOnly
                    ? 'bg-[#0F172A] text-white'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                All Ready ({processedItems.length})
              </button>
            </div>

            <div className="flex items-center gap-1.5">
              {infoOnlyEntries.length > 0 && (
                <button
                  type="button"
                  disabled={bulkBusy}
                  onClick={() =>
                    void handleBulkArchiveIds(
                      infoOnlyEntries.map((e) => e.item.id),
                      'Archived info-only messages'
                    )
                  }
                  className="min-h-[32px] px-2.5 rounded-lg bg-white border border-slate-200 text-slate-700 text-[11px] font-semibold hover:bg-slate-50 disabled:opacity-50 inline-flex items-center gap-1 cursor-pointer"
                >
                  <Archive className="w-3 h-3 text-slate-500" aria-hidden="true" />
                  <span>Archive Info ({infoOnlyEntries.length})</span>
                </button>
              )}
              {visibleEntries.length > 1 && (
                <button
                  type="button"
                  disabled={bulkBusy}
                  onClick={() =>
                    void handleBulkArchiveIds(
                      visibleEntries.map((e) => e.item.id),
                      'Marked visible items reviewed'
                    )
                  }
                  className="min-h-[32px] px-2.5 rounded-lg bg-emerald-50 border border-emerald-200 text-emerald-800 text-[11px] font-semibold hover:bg-emerald-100 disabled:opacity-50 inline-flex items-center gap-1 cursor-pointer"
                >
                  <Check className="w-3 h-3" aria-hidden="true" />
                  <span>Mark All Reviewed</span>
                </button>
              )}
            </div>
          </div>

          {visibleEntries.length === 0 ? (
            <div className="bg-white border border-slate-200 rounded-2xl p-4 text-center space-y-2">
              <p className="text-xs font-semibold text-slate-800">
                No messages with suggested actions right now
              </p>
              <p className="text-[11px] text-slate-500">
                {infoOnlyEntries.length} info-only message
                {infoOnlyEntries.length === 1 ? ' is' : 's are'} hidden under Actions Only.
              </p>
              <div className="flex items-center justify-center gap-2 pt-1">
                <button
                  type="button"
                  onClick={() => setActionsOnlyMode(false)}
                  className="min-h-[34px] px-3 rounded-lg bg-slate-100 text-slate-800 text-[11px] font-semibold hover:bg-slate-200 cursor-pointer"
                >
                  Show All ({processedItems.length})
                </button>
                {infoOnlyEntries.length > 0 && (
                  <button
                    type="button"
                    disabled={bulkBusy}
                    onClick={() =>
                      void handleBulkArchiveIds(
                        infoOnlyEntries.map((e) => e.item.id),
                        'Archived info-only messages'
                      )
                    }
                    className="min-h-[34px] px-3 rounded-lg bg-[#0F172A] text-white text-[11px] font-semibold hover:bg-slate-800 disabled:opacity-50 cursor-pointer"
                  >
                    Archive Info ({infoOnlyEntries.length})
                  </button>
                )}
              </div>
            </div>
          ) : (
            visibleEntries.map(({ item, validActions }) => {
            const busy = busyId === item.id;
            const priorityColor =
              item.ai_priority === 'High'
                ? 'text-red-700'
                : item.ai_priority === 'Low'
                  ? 'text-slate-400'
                  : 'text-slate-600';

            const matchedContact = matchWhatsappContact(
              {
                sender: item.sender,
                groupName: item.group_name,
                messageText: item.message_text,
              },
              appSettings.whatsappContacts
            );
            const isSelfItem =
              isSelfWhatsappSender(item.sender) || matchedContact?.role === 'Me (PM)';
            const msgDate = formatDateInTimeZone(item.received_at) || logDate;
            const yesterdayISO = shiftIsoDate(logDate, -1);
            const isOlderDate = msgDate !== logDate;
            const chosenTargetDate = targetDateOverrides[item.id] ?? msgDate;
            const dateBadgeLabel =
              msgDate === yesterdayISO
                ? `From Yesterday · ${formatDateShort(msgDate)}`
                : `From ${formatDateShort(msgDate)}`;

            return (
              <div
                key={item.id}
                className="bg-white border border-slate-200 rounded-2xl overflow-hidden"
              >
                <div className="p-3.5 space-y-2">
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0">
                      <div className="flex flex-wrap items-center gap-1.5">
                        <p className="text-xs font-semibold text-slate-900 truncate">
                          {isSelfItem && (
                            <span className="text-[#C2410C] font-bold mr-1.5">You ·</span>
                          )}
                          {item.group_name ||
                            matchedContact?.displayName ||
                            stripSelfWhatsappPrefix(item.sender) ||
                            'WhatsApp Update'}
                        </p>
                        {isOlderDate && (
                          <span className="px-1.5 py-0.5 rounded bg-amber-50 border border-amber-200 text-[10px] font-semibold text-amber-900 tabular-nums shrink-0">
                            {dateBadgeLabel}
                          </span>
                        )}
                      </div>
                      <p className="text-[11px] text-slate-500 tabular-nums">
                        {item.sender && item.group_name
                          ? `${matchedContact?.displayName || stripSelfWhatsappPrefix(item.sender)} · `
                          : ''}
                        {matchedContact ? `${matchedContact.role} · ` : ''}
                        {formatRelativeTime(item.received_at)}
                        {item.ai_site_name ? ` · ${item.ai_site_name}` : ''}
                      </p>
                    </div>
                    <span className={`text-[11px] font-semibold shrink-0 ${priorityColor}`}>
                      {item.ai_priority}
                    </span>
                  </div>

                  <p className="text-xs font-medium text-slate-900 leading-snug">
                    {item.ai_summary}
                  </p>

                  {item.ai_watchout && (
                    <div className="flex items-start gap-2 rounded-xl bg-amber-50 border border-amber-200 px-3 py-2 text-xs text-amber-900">
                      <AlertTriangle
                        className="w-3.5 h-3.5 shrink-0 mt-0.5 text-amber-700"
                        aria-hidden="true"
                      />
                      <span>{item.ai_watchout}</span>
                    </div>
                  )}

                  <p className="text-[11px] text-slate-500 bg-slate-50 border border-slate-100 rounded-lg px-2.5 py-2 whitespace-pre-wrap break-words">
                    “{item.message_text}”
                  </p>

                  {validActions.length > 0 && (
                    <div className="space-y-1.5 pt-1">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <p className="text-[11px] font-semibold text-slate-700">
                          Suggested Actions ({validActions.length})
                        </p>
                        {isOlderDate && (
                          <div
                            role="group"
                            aria-label="Target log date"
                            className="inline-flex rounded-lg bg-slate-100 p-0.5 text-[10px] font-semibold"
                          >
                            <button
                              type="button"
                              onClick={() =>
                                setTargetDateOverrides((prev) => ({
                                  ...prev,
                                  [item.id]: msgDate,
                                }))
                              }
                              className={`px-2 py-1 rounded-md cursor-pointer transition-colors ${
                                chosenTargetDate === msgDate
                                  ? 'bg-[#0F172A] text-white'
                                  : 'text-slate-600 hover:text-slate-900'
                              }`}
                            >
                              Log to {formatDateShort(msgDate)}
                            </button>
                            <button
                              type="button"
                              onClick={() =>
                                setTargetDateOverrides((prev) => ({
                                  ...prev,
                                  [item.id]: logDate,
                                }))
                              }
                              className={`px-2 py-1 rounded-md cursor-pointer transition-colors ${
                                chosenTargetDate === logDate
                                  ? 'bg-[#0F172A] text-white'
                                  : 'text-slate-600 hover:text-slate-900'
                              }`}
                            >
                              Log to Today
                            </button>
                          </div>
                        )}
                      </div>
                      {validActions.map((act) => (
                        <div
                          key={act.id}
                          className="text-xs text-slate-700 bg-slate-50 border border-slate-200 rounded-lg px-2.5 py-1.5"
                        >
                          <span className="font-semibold text-slate-900">{act.label}:</span>{' '}
                          {act.detail}
                          {act.type === 'create_curing_timer' && (
                            <span className="ml-1.5 inline-block px-1.5 py-0.5 rounded bg-orange-50 border border-orange-200 text-[10px] font-semibold text-[#C2410C] tabular-nums">
                              Cast: {formatDateShort(act.castDate || chosenTargetDate)}
                            </span>
                          )}
                        </div>
                      ))}
                    </div>
                  )}

                  {item.ai_draft_reply && (
                    <div className="flex items-start justify-between gap-2 rounded-lg border border-slate-200 px-2.5 py-2 text-xs text-slate-700">
                      <span className="whitespace-pre-wrap break-words leading-snug">
                        Draft: {item.ai_draft_reply}
                      </span>
                      <button
                        type="button"
                        onClick={() =>
                          void handleCopy(`reply-${item.id}`, item.ai_draft_reply)
                        }
                        className="min-h-[32px] px-2.5 rounded-md bg-slate-100 text-slate-800 text-[11px] font-semibold hover:bg-slate-200 inline-flex items-center gap-1 shrink-0 cursor-pointer"
                      >
                        {copiedKey === `reply-${item.id}` ? (
                          <>
                            <Check className="w-3 h-3 text-emerald-700" aria-hidden="true" />
                            <span>Copied</span>
                          </>
                        ) : (
                          <>
                            <Copy className="w-3 h-3" aria-hidden="true" />
                            <span>Copy</span>
                          </>
                        )}
                      </button>
                    </div>
                  )}
                </div>

                <div className="px-3.5 py-2.5 bg-slate-50 border-t border-slate-200 flex items-center gap-2">
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() =>
                      void handleApplyInboxItem(item, validActions, chosenTargetDate)
                    }
                    className="flex-1 min-h-[40px] rounded-xl bg-emerald-700 text-white text-xs font-semibold hover:bg-emerald-800 disabled:opacity-60 inline-flex items-center justify-center gap-1.5 cursor-pointer"
                  >
                    <CheckCircle2 className="w-3.5 h-3.5" aria-hidden="true" />
                    <span>
                      {validActions.length > 0
                        ? `Apply ${validActions.length} ${validActions.length === 1 ? 'Action' : 'Actions'}`
                        : 'Mark Reviewed'}
                    </span>
                  </button>
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => void handleDismissItem(item.id)}
                    aria-label="Dismiss notification"
                    className="min-w-[40px] min-h-[40px] rounded-xl border border-slate-200 bg-white text-slate-600 hover:bg-slate-100 inline-flex items-center justify-center cursor-pointer"
                  >
                    <Trash2 className="w-3.5 h-3.5" aria-hidden="true" />
                  </button>
                </div>
              </div>
            );
          })
          )}
        </div>
      )}

      {useSupabase && !loading && processedItems.length === 0 && pendingItems.length === 0 && (
        <div className="bg-white border border-slate-200 rounded-2xl p-4 text-center space-y-1">
          <p className="text-sm font-semibold text-slate-800">Inbox is clear</p>
          <p className="text-xs text-slate-500">
            New filtered WhatsApp notifications from MacroDroid will queue here and batch
            when your scheduled MacroDroid timer runs (or tap Run Batch Now).
          </p>
        </div>
      )}

      {/* Reviewed / Archived History */}
      {useSupabase && (
        <div className="bg-white border border-slate-200 rounded-2xl overflow-hidden">
          <button
            type="button"
            onClick={() => {
              const next = !archivedOpen;
              setArchivedOpen(next);
              if (next && archivedItems.length === 0) {
                void loadArchived();
              }
            }}
            aria-expanded={archivedOpen}
            className="w-full min-h-[46px] px-4 py-2.5 flex items-center justify-between text-left text-xs font-semibold text-slate-900 hover:bg-slate-50 cursor-pointer"
          >
            <span className="inline-flex items-center gap-2">
              <Archive className="w-3.5 h-3.5 text-slate-500" aria-hidden="true" />
              <span>Reviewed &amp; Archived History</span>
            </span>
            {archivedOpen ? (
              <ChevronUp className="w-4 h-4 text-slate-500" aria-hidden="true" />
            ) : (
              <ChevronDown className="w-4 h-4 text-slate-500" aria-hidden="true" />
            )}
          </button>

          {archivedOpen && (
            <div className="border-t border-slate-100 divide-y divide-slate-100">
              {archivedItems.length > 0 && (
                <div className="px-3.5 py-2 bg-slate-50 flex items-center justify-between gap-2">
                  <span className="text-[11px] text-slate-500 tabular-nums">
                    Showing last {archivedItems.length} archived
                  </span>
                  {confirmClearArchived ? (
                    <div className="flex items-center gap-1.5">
                      <button
                        type="button"
                        disabled={clearingArchived}
                        onClick={() => void handleClearArchivedHistory()}
                        className="min-h-[30px] px-2.5 rounded-lg bg-red-700 text-white text-[11px] font-semibold hover:bg-red-800 disabled:opacity-60 cursor-pointer"
                      >
                        {clearingArchived ? 'Clearing…' : 'Confirm Clear All'}
                      </button>
                      <button
                        type="button"
                        disabled={clearingArchived}
                        onClick={() => setConfirmClearArchived(false)}
                        className="min-h-[30px] px-2 rounded-lg border border-slate-200 bg-white text-slate-600 text-[11px] font-semibold hover:bg-slate-100 cursor-pointer"
                      >
                        Cancel
                      </button>
                    </div>
                  ) : (
                    <button
                      type="button"
                      onClick={() => setConfirmClearArchived(true)}
                      className="min-h-[30px] px-2.5 rounded-lg border border-slate-200 bg-white text-slate-600 text-[11px] font-semibold hover:text-red-700 hover:bg-red-50 inline-flex items-center gap-1 cursor-pointer"
                    >
                      <Trash2 className="w-3 h-3" aria-hidden="true" />
                      <span>Clear Archived</span>
                    </button>
                  )}
                </div>
              )}
              {loadingArchived ? (
                <div className="px-4 py-3 text-xs text-slate-500 flex items-center gap-2">
                  <Loader2 className="w-3.5 h-3.5 animate-spin" aria-hidden="true" />
                  <span>Loading reviewed items…</span>
                </div>
              ) : archivedItems.length === 0 ? (
                <p className="px-4 py-3 text-xs text-slate-500">
                  No archived or reviewed items yet.
                </p>
              ) : (
                archivedItems.map((arch) => {
                  const archDate = formatDateInTimeZone(arch.received_at);
                  return (
                    <div
                      key={arch.id}
                      className="px-3.5 py-2.5 flex items-start justify-between gap-2"
                    >
                      <div className="min-w-0 flex-1 space-y-1">
                        <div className="flex items-center justify-between gap-2">
                          <p className="text-[11px] font-semibold text-slate-800 truncate">
                            {arch.group_name ||
                              stripSelfWhatsappPrefix(arch.sender) ||
                              'WhatsApp'}
                            {arch.ai_site_name ? ` · ${arch.ai_site_name}` : ''}
                          </p>
                          <span className="text-[10px] text-slate-400 tabular-nums shrink-0">
                            {archDate ? `${formatDateShort(archDate)} · ` : ''}
                            {formatRelativeTime(arch.processed_at || arch.received_at)}
                          </span>
                        </div>
                        <p className="text-xs text-slate-700 leading-snug break-words">
                          {arch.ai_summary || arch.message_text}
                        </p>
                      </div>
                      <button
                        type="button"
                        disabled={busyId === arch.id}
                        onClick={() => void handleDeleteArchivedItem(arch.id)}
                        aria-label="Delete archived WhatsApp item"
                        className="min-w-[32px] min-h-[32px] rounded-lg border border-slate-200 text-slate-400 hover:text-red-700 hover:bg-red-50 inline-flex items-center justify-center shrink-0 cursor-pointer"
                      >
                        <Trash2 className="w-3.5 h-3.5" aria-hidden="true" />
                      </button>
                    </div>
                  );
                })
              )}
            </div>
          )}
        </div>
      )}

      {/* Phase 3 Hybrid RAG Memory Sync */}
      {useSupabase && (
        <div className="bg-white border border-slate-200 rounded-2xl px-3.5 py-3 flex items-center justify-between gap-2.5">
          <div className="min-w-0">
            <p className="text-xs font-semibold text-slate-900 inline-flex items-center gap-1.5">
              <Database className="w-3.5 h-3.5 text-[#C2410C]" aria-hidden="true" />
              <span>Multi-Week RAG Memory</span>
            </p>
            <p className="text-[11px] text-slate-500 mt-0.5 leading-snug">
              {!ragStatus.checked
                ? 'Checking Supabase RAG index…'
                : !ragStatus.schemaReady
                  ? 'Run Phase 3 SQL migration in Supabase to unlock vector + keyword search.'
                  : `${ragStatus.totalChunks} chunks indexed (SOPs, logs, blockers, WhatsApp).`}
            </p>
          </div>
          {ragStatus.schemaReady && (
            <button
              type="button"
              disabled={ragSyncing}
              onClick={() => void handleRagSync()}
              className="min-h-[38px] px-3 rounded-xl bg-slate-900 text-white hover:bg-slate-800 disabled:opacity-50 text-[11px] font-semibold inline-flex items-center gap-1.5 shrink-0 cursor-pointer"
            >
              {ragSyncing ? (
                <Loader2 className="w-3.5 h-3.5 animate-spin" aria-hidden="true" />
              ) : (
                <RefreshCw className="w-3.5 h-3.5" aria-hidden="true" />
              )}
              <span>{ragSyncing ? 'Indexing…' : 'Sync History'}</span>
            </button>
          )}
        </div>
      )}

      {/* MacroDroid Setup Guide */}
      <div className="bg-white border border-slate-200 rounded-2xl overflow-hidden">
        <button
          type="button"
          onClick={() => setGuideOpen((o) => !o)}
          aria-expanded={guideOpen}
          className="w-full min-h-[48px] px-4 py-3 flex items-center justify-between text-left text-xs font-semibold text-slate-900 hover:bg-slate-50 cursor-pointer"
        >
          <span>MacroDroid Setup Guide (Android)</span>
          {guideOpen ? (
            <ChevronUp className="w-4 h-4 text-slate-500" aria-hidden="true" />
          ) : (
            <ChevronDown className="w-4 h-4 text-slate-500" aria-hidden="true" />
          )}
        </button>

        {guideOpen && (
          <div className="px-4 pb-4 pt-1 border-t border-slate-100 space-y-3 text-xs text-slate-700 leading-relaxed">
            <div className="space-y-2">
              <p className="font-semibold text-slate-900">
                Macro 1 — Queue WhatsApp Messages
              </p>
              <ol className="list-decimal list-inside space-y-1">
                <li>
                  Trigger: <strong>Notification Received → WhatsApp</strong>. If filtering
                  multiple names, either keep <strong>Any Content</strong> + enable{' '}
                  <strong>Settings → Only Allow Listed Names</strong>, or add one separate
                  trigger per group/name (never comma-separated in one box).
                </li>
                <li>
                  Action 1: <strong>Wait 2 seconds</strong> (and turn on{' '}
                  <strong>Prevent multiple triggers</strong>) so rapid message bursts do not
                  stall your Wi-Fi connection.
                </li>
                <li>
                  Action 2: <strong>HTTP Request → POST</strong> to the URL below with header{' '}
                  <span className="font-mono">x-ingest-secret</span> (Content Type:{' '}
                  <span className="font-mono">text/plain</span> or{' '}
                  <span className="font-mono">application/json</span>):
                </li>
              </ol>

              <div className="flex items-center gap-2 bg-slate-50 border border-slate-200 rounded-lg px-2.5 py-2">
                <code className="text-[11px] font-mono text-slate-900 truncate flex-1">
                  {ingestUrl}
                </code>
                <button
                  type="button"
                  onClick={() => void handleCopy('ingest-url', ingestUrl)}
                  className="min-h-[30px] px-2 rounded bg-white border border-slate-200 text-[11px] font-semibold text-slate-700 inline-flex items-center gap-1 shrink-0 cursor-pointer"
                >
                  {copiedKey === 'ingest-url' ? 'Copied' : 'Copy'}
                </button>
              </div>

              <code className="block text-[11px] font-mono bg-slate-50 border border-slate-200 rounded-lg px-2.5 py-2 text-slate-800">
                x-ingest-secret: YOUR_WHATSAPP_INGEST_SECRET
              </code>

              <div className="space-y-1">
                <div className="flex items-center justify-between">
                  <p className="font-semibold text-slate-900">JSON Body</p>
                  <button
                    type="button"
                    onClick={() => void handleCopy('macro-body', macroBodyTemplate)}
                    className="text-[11px] font-semibold text-[#C2410C] hover:underline cursor-pointer"
                  >
                    {copiedKey === 'macro-body' ? 'Copied ✓' : 'Copy JSON'}
                  </button>
                </div>
                <pre className="text-[11px] font-mono bg-slate-50 border border-slate-200 rounded-lg p-2.5 overflow-x-auto text-slate-800">
                  {macroBodyTemplate}
                </pre>
                <p className="text-[11px] text-amber-800 bg-amber-50 border border-amber-200 rounded-lg px-2.5 py-1.5">
                  Include both <span className="font-mono">[not_text_big]</span> and{' '}
                  <span className="font-mono">[not_text_lines]</span> (square brackets, not{' '}
                  <span className="font-mono">{'{...}'}</span>). MacroDroid{' '}
                  <strong>HTTP 202</strong> means queued; <strong>HTTP 200</strong> means
                  ignored/skipped/duplicate (check the filter notices above).
                </p>
              </div>
            </div>

            <div className="pt-2 border-t border-slate-100 space-y-2">
              <p className="font-semibold text-slate-900">
                Macro 2 — Afternoon Batch Timer (Pairs with Morning Vercel Cron)
              </p>
              <p className="text-[11px] text-slate-600">
                Vercel Hobby runs one daily morning batch at <strong>08:45 NPT</strong> (03:00 UTC).
                Use MacroDroid for afternoon runs.
              </p>
              <ol className="list-decimal list-inside space-y-1">
                <li>
                  Trigger: <strong>Date/Time → Time of Day</strong> (e.g., <strong>13:00</strong> and{' '}
                  <strong>17:30 NPT</strong>, or a Regular Interval).
                </li>
                <li>
                  Action: <strong>HTTP Request → POST</strong> to the URL below with the
                  same <span className="font-mono">x-ingest-secret</span> header (or{' '}
                  <span className="font-mono">Authorization: Bearer CRON_SECRET</span>) and
                  set HTTP Request <strong>Timeout</strong> to <strong>60 seconds</strong>:
                </li>
              </ol>

              <div className="flex items-center gap-2 bg-slate-50 border border-slate-200 rounded-lg px-2.5 py-2">
                <code className="text-[11px] font-mono text-slate-900 truncate flex-1">
                  {processUrl}
                </code>
                <button
                  type="button"
                  onClick={() => void handleCopy('process-url', processUrl)}
                  className="min-h-[30px] px-2 rounded bg-white border border-slate-200 text-[11px] font-semibold text-slate-700 inline-flex items-center gap-1 shrink-0 cursor-pointer"
                >
                  {copiedKey === 'process-url' ? 'Copied' : 'Copy'}
                </button>
              </div>
            </div>

            <div className="pt-2 border-t border-slate-100 space-y-2">
              <p className="font-semibold text-slate-900">
                Macro 3 — My Second WhatsApp (Optional)
              </p>
              <p className="text-[11px] text-slate-600">
                Any WhatsApp message whose name matches{' '}
                <strong className="text-[#C2410C]">Me (PM)</strong> (already set to{' '}
                <span className="font-mono">sachet</span> in <strong>Settings → WhatsApp Contacts &amp; Roles</strong>) is
                automatically treated as you. Only use Macro 3 if you want to tag messages
                from a separate account without your name in it.
              </p>
              <ol className="list-decimal list-inside space-y-1">
                <li>
                  Trigger: <strong>Notification Received</strong> → filter by your second
                  WhatsApp number/name (or select <strong>WhatsApp Business</strong> if
                  sent from another phone into your chats).
                </li>
                <li>
                  Action: <strong>HTTP Request → POST</strong> to the same ingest URL and{' '}
                  <span className="font-mono">x-ingest-secret</span> header, using this
                  JSON body:
                </li>
              </ol>

              <div className="space-y-1">
                <div className="flex items-center justify-between">
                  <p className="font-semibold text-slate-900">Self / Sent JSON Body</p>
                  <button
                    type="button"
                    onClick={() => void handleCopy('macro-self-body', macroSelfBodyTemplate)}
                    className="text-[11px] font-semibold text-[#C2410C] hover:underline cursor-pointer"
                  >
                    {copiedKey === 'macro-self-body' ? 'Copied ✓' : 'Copy JSON'}
                  </button>
                </div>
                <pre className="text-[11px] font-mono bg-slate-50 border border-slate-200 rounded-lg p-2.5 overflow-x-auto text-slate-800">
                  {macroSelfBodyTemplate}
                </pre>
              </div>
              <p className="text-[11px] text-slate-500">
                Tip: Android only fires notifications for received messages — if both apps
                are on one phone, post quick updates into a site/notes group from your
                second WhatsApp so your primary WhatsApp receives the notification.
              </p>
            </div>

            <p className="text-[11px] text-slate-500">
              Disable battery optimization for MacroDroid on Android and run the updated{' '}
              <span className="font-mono">supabase/schema.sql</span> once so the{' '}
              <span className="font-mono">whatsapp_inbox</span> table exists.
            </p>
          </div>
        )}
      </div>
    </div>
  );
}
