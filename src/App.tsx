import {
  AlertOctagon,
  BarChart3,
  BookOpen,
  ClipboardCheck,
  History,
  ListChecks,
  LogOut,
  RefreshCw,
  Settings,
} from 'lucide-react';
import { useCallback, useEffect, useMemo, useState } from 'react';
import { AiHelperDrawer } from './components/AiHelperDrawer';
import { AuthGate } from './components/AuthGate';
import { BlockerModal } from './components/BlockerModal';
import { BlockersTab } from './components/BlockersTab';
import { ErpInsightsTab } from './components/ErpInsightsTab';
import { HistoryTab } from './components/HistoryTab';
import { JcgSpecsDrawer } from './components/JcgSpecsDrawer';
import { OfflineBanner } from './components/OfflineBanner';
import { PWAInstallButton } from './components/PWAInstallButton';
import { RoutineTab } from './components/RoutineTab';
import { SettingsDrawer } from './components/SettingsDrawer';
import { SopTimersTab } from './components/SopTimersTab';
import {
  archiveBlocker,
  archiveResolvedBlockers,
  createSeedWorkspace,
  deleteBlocker,
  deleteCompletedCuringTimers,
  deleteCuringTimer,
  deleteDailySummary,
  deleteHoldPoint,
  deleteSiteLog,
  fetchWorkspace,
  insertBlocker,
  insertCuringTimer,
  restoreArchivedBlocker,
  saveLocalWorkspace,
  updateBlockerStatus,
  updateCuringTimerCompleted,
  upsertDailySummary,
  upsertHoldPoint,
  upsertMilestone,
  upsertRoutineCheck,
  upsertSiteLog,
} from './lib/data-store';
import {
  appendNoteLine,
  isDuplicateBlockerAction,
  isDuplicateCuringTimerAction,
  type AiChatAction,
} from './lib/ai-actions';
import {
  getTodayISO,
  isSiteRoutineKeyForItem,
  makeSiteRoutineKey,
} from './lib/domain-utils';
import { CURING_RULES, type SiteToggleKey } from './lib/jcg-standards';
import { isSupabaseConfigured, supabase } from './lib/supabase';
import type { ErpCompactDigest } from './lib/jadan-erp';
import type {
  AppTab,
  BlockerCategory,
  BlockerStatus,
  PmSiteLog,
  SiteCuringTimer,
  SiteHoldPoint,
  SiteMilestone,
  WorkspaceData,
} from './types/database';

const NAV_ITEMS: { id: AppTab; label: string; shortLabel: string; icon: typeof ListChecks }[] = [
  { id: 'routine', label: 'Routine & Daily Log', shortLabel: 'Routine', icon: ListChecks },
  { id: 'sop', label: 'SOP & Timers', shortLabel: 'SOP', icon: ClipboardCheck },
  { id: 'blockers', label: 'Blockers', shortLabel: 'Blockers', icon: AlertOctagon },
  { id: 'erp', label: 'ERP Insights', shortLabel: 'ERP', icon: BarChart3 },
  { id: 'history', label: 'History & Search', shortLabel: 'History', icon: History },
];

export default function App() {
  const autostart =
    typeof window !== 'undefined' &&
    new URLSearchParams(window.location.search).get('autostart') === '1';

  const [authReady, setAuthReady] = useState(!isSupabaseConfigured);
  const [hasSession, setHasSession] = useState(false);
  const [localModeForced, setLocalModeForced] = useState(!isSupabaseConfigured || autostart);
  const [loggedOut, setLoggedOut] = useState(false);
  const [userEmail, setUserEmail] = useState<string | null>(null);

  const useSupabase = isSupabaseConfigured && hasSession && !localModeForced && !loggedOut;

  const [workspace, setWorkspace] = useState<WorkspaceData>(() => createSeedWorkspace());
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);

  const [activeTab, setActiveTab] = useState<AppTab>('routine');
  const [logDate, setLogDate] = useState<string>(() => getTodayISO());
  const [selectedSiteId, setSelectedSiteId] = useState<string>('site-kaushaltar');
  const [sopSubView, setSopSubView] = useState<'hold-points' | 'timers' | 'milestones'>('hold-points');
  const [specsOpen, setSpecsOpen] = useState(false);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [blockerModalOpen, setBlockerModalOpen] = useState(false);
  const [blockerDefaultSiteId, setBlockerDefaultSiteId] = useState<string | undefined>(
    undefined
  );
  const [erpDigest, setErpDigest] = useState<ErpCompactDigest | null>(null);

  // Load latest ERP snapshot read-only so SOP & Timers can display synced phases, scope & docs
  useEffect(() => {
    if (!useSupabase || !supabase) {
      setErpDigest(null);
      return;
    }
    let cancelled = false;
    void (async () => {
      try {
        const { data: sessData } = await supabase.auth.getSession();
        const token = sessData?.session?.access_token;
        if (!token || cancelled) return;
        const resp = await fetch('/api/erp/latest', {
          headers: { Authorization: `Bearer ${token}` },
        });
        if (!resp.ok || cancelled) return;
        const json = (await resp.json()) as {
          snapshot?: { raw_digest?: ErpCompactDigest } | null;
        };
        if (!cancelled && json?.snapshot?.raw_digest) {
          setErpDigest(json.snapshot.raw_digest);
        }
      } catch {
        // Non-blocking: SOP & Timers still work normally offline or before first ERP sync
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [useSupabase]);

  // Scroll back to the top when switching tabs so sticky headers never clip content
  useEffect(() => {
    window.scrollTo({ top: 0, behavior: 'instant' as ScrollBehavior });
  }, [activeTab]);

  // Check Supabase auth session when configured
  useEffect(() => {
    if (!isSupabaseConfigured || !supabase) {
      setAuthReady(true);
      return;
    }

    let mounted = true;
    supabase.auth.getSession().then(({ data }) => {
      if (!mounted) return;
      const session = data.session;
      setHasSession(Boolean(session));
      setUserEmail(session?.user?.email ?? null);
      if (session) {
        setLocalModeForced(false);
        setLoggedOut(false);
      }
      setAuthReady(true);
    });

    const { data: listener } = supabase.auth.onAuthStateChange((_event, session) => {
      setHasSession(Boolean(session));
      setUserEmail(session?.user?.email ?? null);
      if (session) {
        setLocalModeForced(false);
        setLoggedOut(false);
      }
    });

    return () => {
      mounted = false;
      listener.subscription.unsubscribe();
    };
  }, []);

  const loadData = useCallback(async () => {
    setLoading(true);
    setLoadError(null);
    try {
      const data = await fetchWorkspace(useSupabase);
      setWorkspace(data);
      setSelectedSiteId((prev) =>
        data.sites.some((s) => s.id === prev) ? prev : data.sites[0]?.id ?? prev
      );
    } catch (err) {
      setLoadError(err instanceof Error ? err.message : 'Unable to load workspace data.');
    } finally {
      setLoading(false);
    }
  }, [useSupabase]);

  useEffect(() => {
    if (!authReady) return;
    if (isSupabaseConfigured && !hasSession && !localModeForced) return;
    loadData();
  }, [authReady, hasSession, localModeForced, loadData]);

  // Persist local mode mutations cleanly to localStorage
  const commitLocal = useCallback((updater: (prev: WorkspaceData) => WorkspaceData) => {
    setWorkspace((prev) => {
      const next = updater(prev);
      saveLocalWorkspace(next);
      return next;
    });
  }, []);

  const openBlockerCount = useMemo(
    () =>
      workspace.blockers.filter((b) => b.status === 'Open' || b.status === 'In Progress')
        .length,
    [workspace.blockers]
  );

  const currentSummary = useMemo(
    () => workspace.dailySummaries.find((s) => s.log_date === logDate),
    [workspace.dailySummaries, logDate]
  );

  const handleToggleRoutine = async (
    blockName: string,
    itemKey: string,
    completed: boolean,
    targetDate = logDate
  ) => {
    const optimistic = {
      id: `${targetDate}-${itemKey}`,
      log_date: targetDate,
      block_name: blockName,
      item_key: itemKey,
      completed,
      updated_at: new Date().toISOString(),
    };

    const prevChecks = workspace.routineChecks;
    const applyChecks = (
      checks: WorkspaceData['routineChecks'],
      entries: (typeof optimistic)[]
    ) => {
      const next = [...checks];
      for (const entry of entries) {
        const idx = next.findIndex(
          (c) => c.log_date === entry.log_date && c.item_key === entry.item_key
        );
        if (idx >= 0) next[idx] = entry;
        else next.push(entry);
      }
      return next;
    };

    // Sync any existing site-scoped records for this date + itemKey so Routine and Sites stay aligned
    const matchingScoped = prevChecks.filter(
      (c) => c.log_date === targetDate && isSiteRoutineKeyForItem(c.item_key, itemKey)
    );
    const optimisticEntries = [
      optimistic,
      ...matchingScoped.map((c) => ({
        ...c,
        completed,
        updated_at: optimistic.updated_at,
      })),
    ];

    if (useSupabase) {
      setWorkspace((prev) => ({
        ...prev,
        routineChecks: applyChecks(prev.routineChecks, optimisticEntries),
      }));
      try {
        const savedList = await Promise.all([
          upsertRoutineCheck(true, {
            log_date: targetDate,
            block_name: blockName,
            item_key: itemKey,
            completed,
          }),
          ...matchingScoped.map((c) =>
            upsertRoutineCheck(true, {
              log_date: targetDate,
              block_name: c.block_name,
              item_key: c.item_key,
              completed,
            })
          ),
        ]);
        setWorkspace((prev) => ({
          ...prev,
          routineChecks: applyChecks(prev.routineChecks, savedList),
        }));
      } catch (err) {
        setWorkspace((prev) => ({ ...prev, routineChecks: prevChecks }));
        throw err;
      }
    } else {
      const savedList = await Promise.all([
        upsertRoutineCheck(false, {
          log_date: targetDate,
          block_name: blockName,
          item_key: itemKey,
          completed,
        }),
        ...matchingScoped.map((c) =>
          upsertRoutineCheck(false, {
            log_date: targetDate,
            block_name: c.block_name,
            item_key: c.item_key,
            completed,
          })
        ),
      ]);
      commitLocal((prev) => ({
        ...prev,
        routineChecks: applyChecks(prev.routineChecks, savedList),
      }));
    }
  };

  const handleToggleSiteRoutineItem = async (
    siteId: string,
    checkKey: SiteToggleKey,
    blockName: string,
    itemKey: string,
    completed: boolean
  ) => {
    const scopedKey = makeSiteRoutineKey(siteId, checkKey, itemKey);
    const updatedAt = new Date().toISOString();
    const prevChecks = workspace.routineChecks;

    // When checking true from a site sheet, also mark the global Routine item true.
    // When unchecking false, keep global Routine item true only if another site still has it checked.
    const otherSiteChecked =
      !completed &&
      prevChecks.some(
        (c) =>
          c.log_date === logDate &&
          c.item_key !== scopedKey &&
          isSiteRoutineKeyForItem(c.item_key, itemKey) &&
          c.completed
      );
    const nextGlobalCompleted = completed ? true : otherSiteChecked;

    const applyChecks = (
      checks: WorkspaceData['routineChecks'],
      entries: WorkspaceData['routineChecks']
    ) => {
      const next = [...checks];
      for (const entry of entries) {
        const idx = next.findIndex(
          (c) => c.log_date === entry.log_date && c.item_key === entry.item_key
        );
        if (idx >= 0) next[idx] = entry;
        else next.push(entry);
      }
      return next;
    };

    const optimisticScoped = {
      id: `${logDate}-${scopedKey}`,
      log_date: logDate,
      block_name: blockName,
      item_key: scopedKey,
      completed,
      updated_at: updatedAt,
    };
    const optimisticGlobal = {
      id: `${logDate}-${itemKey}`,
      log_date: logDate,
      block_name: blockName,
      item_key: itemKey,
      completed: nextGlobalCompleted,
      updated_at: updatedAt,
    };

    if (useSupabase) {
      setWorkspace((prev) => ({
        ...prev,
        routineChecks: applyChecks(prev.routineChecks, [optimisticScoped, optimisticGlobal]),
      }));
      try {
        const [savedScoped, savedGlobal] = await Promise.all([
          upsertRoutineCheck(true, {
            log_date: logDate,
            block_name: blockName,
            item_key: scopedKey,
            completed,
          }),
          upsertRoutineCheck(true, {
            log_date: logDate,
            block_name: blockName,
            item_key: itemKey,
            completed: nextGlobalCompleted,
          }),
        ]);
        setWorkspace((prev) => ({
          ...prev,
          routineChecks: applyChecks(prev.routineChecks, [savedScoped, savedGlobal]),
        }));
      } catch (err) {
        setWorkspace((prev) => ({ ...prev, routineChecks: prevChecks }));
        throw err;
      }
    } else {
      const [savedScoped, savedGlobal] = await Promise.all([
        upsertRoutineCheck(false, {
          log_date: logDate,
          block_name: blockName,
          item_key: scopedKey,
          completed,
        }),
        upsertRoutineCheck(false, {
          log_date: logDate,
          block_name: blockName,
          item_key: itemKey,
          completed: nextGlobalCompleted,
        }),
      ]);
      commitLocal((prev) => ({
        ...prev,
        routineChecks: applyChecks(prev.routineChecks, [savedScoped, savedGlobal]),
      }));
    }
  };

  const handleSaveSummary = async (
    targetDate: string,
    payload: {
      general_log: string;
      ceo_simon_sync_notes: string;
      tomorrow_priorities: string;
    }
  ) => {
    const saved = await upsertDailySummary(useSupabase, {
      log_date: targetDate,
      ...payload,
    });
    const updater = (prev: WorkspaceData) => {
      const idx = prev.dailySummaries.findIndex((s) => s.log_date === targetDate);
      const next = [...prev.dailySummaries];
      if (idx >= 0) next[idx] = saved;
      else next.unshift(saved);
      return { ...prev, dailySummaries: next };
    };
    if (useSupabase) setWorkspace(updater);
    else commitLocal(updater);
  };

  const handleSaveSiteLog = async (
    siteId: string,
    patch: Partial<Omit<PmSiteLog, 'id' | 'log_date' | 'site_id' | 'updated_at'>>
  ) => {
    const existing = workspace.siteLogs.find(
      (l) => l.log_date === logDate && l.site_id === siteId
    );
    const merged: Omit<PmSiteLog, 'id' | 'updated_at'> = {
      log_date: logDate,
      site_id: siteId,
      focus_tag: patch.focus_tag ?? existing?.focus_tag ?? 'Normal',
      morning_ok: patch.morning_ok ?? existing?.morning_ok ?? false,
      tech_drawing_ok: patch.tech_drawing_ok ?? existing?.tech_drawing_ok ?? false,
      client_updated: patch.client_updated ?? existing?.client_updated ?? false,
      erp_dsr_ok: patch.erp_dsr_ok ?? existing?.erp_dsr_ok ?? false,
      bill_stock_ok: patch.bill_stock_ok ?? existing?.bill_stock_ok ?? false,
      tomorrow_ordered: patch.tomorrow_ordered ?? existing?.tomorrow_ordered ?? false,
      pm_log_note: patch.pm_log_note ?? existing?.pm_log_note ?? '',
      audit_or_transfer_note:
        patch.audit_or_transfer_note ?? existing?.audit_or_transfer_note ?? '',
    };

    const applyLog = (logs: PmSiteLog[], entry: PmSiteLog) => {
      const idx = logs.findIndex(
        (l) => l.log_date === entry.log_date && l.site_id === entry.site_id
      );
      if (idx >= 0) {
        const next = [...logs];
        next[idx] = entry;
        return next;
      }
      return [entry, ...logs];
    };

    if (useSupabase) {
      const optimistic: PmSiteLog = {
        id: existing?.id ?? `opt-${logDate}-${siteId}`,
        ...merged,
        updated_at: new Date().toISOString(),
      };
      const prevLogs = workspace.siteLogs;
      setWorkspace((prev) => ({
        ...prev,
        siteLogs: applyLog(prev.siteLogs, optimistic),
      }));
      try {
        const saved = await upsertSiteLog(true, merged);
        setWorkspace((prev) => ({
          ...prev,
          siteLogs: applyLog(prev.siteLogs, saved),
        }));
      } catch (err) {
        setWorkspace((prev) => ({ ...prev, siteLogs: prevLogs }));
        throw err;
      }
    } else {
      const saved = await upsertSiteLog(false, merged);
      commitLocal((prev) => ({
        ...prev,
        siteLogs: applyLog(prev.siteLogs, saved),
      }));
    }
  };

  const handleCreateBlocker = async (payload: {
    site_id: string;
    category: BlockerCategory;
    title: string;
    assigned_to: string;
    due_date: string | null;
  }) => {
    const created = await insertBlocker(useSupabase, {
      ...payload,
      status: 'Open',
    });
    const updater = (prev: WorkspaceData) => ({
      ...prev,
      blockers: [created, ...prev.blockers],
    });
    if (useSupabase) setWorkspace(updater);
    else commitLocal(updater);
  };

  const handleUpdateBlockerStatus = async (id: string, status: BlockerStatus) => {
    const updated = await updateBlockerStatus(useSupabase, id, status);
    const updater = (prev: WorkspaceData) => ({
      ...prev,
      blockers: prev.blockers.map((b) =>
        b.id === id ? { ...b, ...updated } : b
      ),
    });
    if (useSupabase) setWorkspace(updater);
    else commitLocal(updater);
  };

  const handleDeleteBlocker = async (id: string) => {
    await deleteBlocker(useSupabase, id);
    const updater = (prev: WorkspaceData) => ({
      ...prev,
      blockers: prev.blockers.filter((b) => b.id !== id),
    });
    if (useSupabase) setWorkspace(updater);
    else commitLocal(updater);
  };

  const handleArchiveBlocker = async (id: string) => {
    const archived_at = await archiveBlocker(useSupabase, id);
    const updater = (prev: WorkspaceData) => ({
      ...prev,
      blockers: prev.blockers.map((b) => (b.id === id ? { ...b, archived_at } : b)),
    });
    if (useSupabase) setWorkspace(updater);
    else commitLocal(updater);
  };

  const handleArchiveResolvedBlockers = async () => {
    const archived_at = await archiveResolvedBlockers(useSupabase);
    const updater = (prev: WorkspaceData) => ({
      ...prev,
      blockers: prev.blockers.map((b) =>
        b.status === 'Resolved' && !b.archived_at ? { ...b, archived_at } : b
      ),
    });
    if (useSupabase) setWorkspace(updater);
    else commitLocal(updater);
  };

  const handleRestoreBlocker = async (id: string) => {
    await restoreArchivedBlocker(useSupabase, id);
    const updater = (prev: WorkspaceData) => ({
      ...prev,
      blockers: prev.blockers.map((b) =>
        b.id === id ? { ...b, archived_at: null } : b
      ),
    });
    if (useSupabase) setWorkspace(updater);
    else commitLocal(updater);
  };

  const handleDeleteDailySummary = async (targetDate: string) => {
    await deleteDailySummary(useSupabase, targetDate);
    const updater = (prev: WorkspaceData) => ({
      ...prev,
      dailySummaries: prev.dailySummaries.filter((s) => s.log_date !== targetDate),
    });
    if (useSupabase) setWorkspace(updater);
    else commitLocal(updater);
  };

  const handleDeleteSiteLog = async (targetDate: string, siteId: string) => {
    await deleteSiteLog(useSupabase, targetDate, siteId);
    const updater = (prev: WorkspaceData) => ({
      ...prev,
      siteLogs: prev.siteLogs.filter(
        (l) => !(l.log_date === targetDate && l.site_id === siteId)
      ),
    });
    if (useSupabase) setWorkspace(updater);
    else commitLocal(updater);
  };

  const handleDeleteHoldPoint = async (id: string) => {
    await deleteHoldPoint(useSupabase, id);
    const updater = (prev: WorkspaceData) => ({
      ...prev,
      holdPoints: prev.holdPoints.filter((h) => h.id !== id),
    });
    if (useSupabase) setWorkspace(updater);
    else commitLocal(updater);
  };

  const handleSaveHoldPoint = async (
    record: Omit<SiteHoldPoint, 'id' | 'updated_at'>
  ) => {
    const saved = await upsertHoldPoint(useSupabase, record);
    const updater = (prev: WorkspaceData) => {
      const idx = prev.holdPoints.findIndex(
        (h) =>
          h.site_id === saved.site_id &&
          h.hp_code === saved.hp_code &&
          h.floor_or_stage === saved.floor_or_stage
      );
      const next = [...prev.holdPoints];
      if (idx >= 0) next[idx] = saved;
      else next.unshift(saved);
      return { ...prev, holdPoints: next };
    };
    if (useSupabase) setWorkspace(updater);
    else commitLocal(updater);
  };

  const handleAddCuringTimer = async (
    record: Omit<SiteCuringTimer, 'id' | 'created_at'>
  ) => {
    const created = await insertCuringTimer(useSupabase, record);
    const updater = (prev: WorkspaceData) => ({
      ...prev,
      curingTimers: [created, ...prev.curingTimers],
    });
    if (useSupabase) setWorkspace(updater);
    else commitLocal(updater);
  };

  const handleToggleCuringTimerCompleted = async (id: string, completed: boolean) => {
    await updateCuringTimerCompleted(useSupabase, id, completed);
    const updater = (prev: WorkspaceData) => ({
      ...prev,
      curingTimers: prev.curingTimers.map((t) =>
        t.id === id ? { ...t, completed } : t
      ),
    });
    if (useSupabase) setWorkspace(updater);
    else commitLocal(updater);
  };

  const handleDeleteCuringTimer = async (id: string) => {
    await deleteCuringTimer(useSupabase, id);
    const updater = (prev: WorkspaceData) => ({
      ...prev,
      curingTimers: prev.curingTimers.filter((t) => t.id !== id),
    });
    if (useSupabase) setWorkspace(updater);
    else commitLocal(updater);
  };

  const handleClearCompletedCuringTimers = async (siteId?: string) => {
    await deleteCompletedCuringTimers(useSupabase, siteId);
    const updater = (prev: WorkspaceData) => ({
      ...prev,
      curingTimers: prev.curingTimers.filter(
        (t) => !(t.completed && (!siteId || t.site_id === siteId))
      ),
    });
    if (useSupabase) setWorkspace(updater);
    else commitLocal(updater);
  };

  const handleSaveMilestone = async (record: Omit<SiteMilestone, 'id'>) => {
    const saved = await upsertMilestone(useSupabase, record);
    const updater = (prev: WorkspaceData) => {
      const idx = prev.milestones.findIndex(
        (m) =>
          m.site_id === saved.site_id &&
          m.milestone_order === saved.milestone_order
      );
      const next = [...prev.milestones];
      if (idx >= 0) next[idx] = saved;
      else next.push(saved);
      return { ...prev, milestones: next };
    };
    if (useSupabase) setWorkspace(updater);
    else commitLocal(updater);
  };

  const handleApplyAiActions = async (
    actions: AiChatAction[],
    options?: { targetDate?: string }
  ) => {
    const effectiveDate = options?.targetDate || logDate;
    const existingSummary = workspace.dailySummaries.find(
      (s) => s.log_date === effectiveDate
    );
    let summaryChanged = false;
    const summaryDraft = {
      general_log: existingSummary?.general_log ?? '',
      ceo_simon_sync_notes: existingSummary?.ceo_simon_sync_notes ?? '',
      tomorrow_priorities: existingSummary?.tomorrow_priorities ?? '',
    };

    // Merge multiple site updates targeting the same siteId so nothing overwrites itself
    const sitePatchMap = new Map<
      string,
      Omit<PmSiteLog, 'id' | 'updated_at'>
    >();
    const getSiteDraft = (siteId: string): Omit<PmSiteLog, 'id' | 'updated_at'> => {
      const existingDraft = sitePatchMap.get(siteId);
      if (existingDraft) return existingDraft;
      const existingLog = workspace.siteLogs.find(
        (l) => l.log_date === effectiveDate && l.site_id === siteId
      );
      const draft: Omit<PmSiteLog, 'id' | 'updated_at'> = {
        log_date: effectiveDate,
        site_id: siteId,
        focus_tag: existingLog?.focus_tag ?? 'Normal',
        morning_ok: existingLog?.morning_ok ?? false,
        tech_drawing_ok: existingLog?.tech_drawing_ok ?? false,
        client_updated: existingLog?.client_updated ?? false,
        erp_dsr_ok: existingLog?.erp_dsr_ok ?? false,
        bill_stock_ok: existingLog?.bill_stock_ok ?? false,
        tomorrow_ordered: existingLog?.tomorrow_ordered ?? false,
        pm_log_note: existingLog?.pm_log_note ?? '',
        audit_or_transfer_note: existingLog?.audit_or_transfer_note ?? '',
      };
      sitePatchMap.set(siteId, draft);
      return draft;
    };

    const routineChanges: { blockName: string; itemKey: string; completed: boolean }[] = [];
    const newBlockers: {
      site_id: string;
      category: BlockerCategory;
      title: string;
      assigned_to: string;
      due_date: string | null;
    }[] = [];
    const resolveIds: string[] = [];
    const newTimers: Omit<SiteCuringTimer, 'id' | 'created_at'>[] = [];

    for (const action of actions) {
      if (action.type === 'toggle_routine' && action.itemKey && action.blockName) {
        routineChanges.push({
          blockName: action.blockName,
          itemKey: action.itemKey,
          completed: action.completed !== false,
        });
      } else if (action.type === 'toggle_site_check' && action.siteId && action.checkKey) {
        const draft = getSiteDraft(action.siteId);
        draft[action.checkKey] = action.completed !== false;
      } else if (action.type === 'set_site_focus' && action.siteId && action.focusTag) {
        const draft = getSiteDraft(action.siteId);
        draft.focus_tag = action.focusTag;
      } else if (action.type === 'append_site_note' && action.siteId && action.text) {
        const draft = getSiteDraft(action.siteId);
        const field = action.noteField ?? 'pm_log_note';
        draft[field] = appendNoteLine(draft[field], action.text);
      } else if (
        action.type === 'update_daily_summary' &&
        action.summaryField &&
        action.text
      ) {
        summaryDraft[action.summaryField] = appendNoteLine(
          summaryDraft[action.summaryField],
          action.text
        );
        summaryChanged = true;
      } else if (action.type === 'create_blocker' && action.siteId && action.title) {
        if (
          !isDuplicateBlockerAction(
            { siteId: action.siteId, title: action.title },
            [
              ...workspace.blockers,
              ...newBlockers.map((nb) => ({
                site_id: nb.site_id,
                title: nb.title,
                status: 'Open',
              })),
            ]
          )
        ) {
          const site = workspace.sites.find((s) => s.id === action.siteId);
          newBlockers.push({
            site_id: action.siteId,
            category: action.category ?? 'General',
            title: action.title,
            assigned_to: action.assignedTo || site?.engineer_name || 'PM',
            due_date: action.dueDate ?? null,
          });
        }
      } else if (action.type === 'resolve_blocker' && action.blockerId) {
        if (!resolveIds.includes(action.blockerId)) {
          resolveIds.push(action.blockerId);
        }
      } else if (
        action.type === 'create_curing_timer' &&
        action.siteId &&
        action.elementType &&
        action.elementLabel
      ) {
        const castDate = action.castDate || effectiveDate;
        if (
          !isDuplicateCuringTimerAction(
            {
              siteId: action.siteId,
              elementType: action.elementType,
              elementLabel: action.elementLabel,
              castDate,
            },
            [
              ...workspace.curingTimers,
              ...newTimers.map((nt) => ({
                site_id: nt.site_id,
                element_type: nt.element_type,
                element_label: nt.element_label,
                cast_or_start_date: nt.cast_or_start_date,
                completed: false,
              })),
            ]
          )
        ) {
          const rule = CURING_RULES[action.elementType];
          newTimers.push({
            site_id: action.siteId,
            element_type: action.elementType,
            element_label: action.elementLabel,
            cast_or_start_date: castDate,
            deshutter_days: rule.deshutterDays,
            curing_days: rule.curingDays,
            completed: false,
          });
        }
      }
    }

    // Apply all routine check updates in sequence through the shared sync handler
    for (const rc of routineChanges) {
      await handleToggleRoutine(rc.blockName, rc.itemKey, rc.completed, effectiveDate);
    }

    // Persist merged site logs cleanly
    if (sitePatchMap.size > 0) {
      const savedLogs = await Promise.all(
        Array.from(sitePatchMap.values()).map((draft) =>
          upsertSiteLog(useSupabase, draft)
        )
      );
      const updater = (prev: WorkspaceData) => {
        const next = [...prev.siteLogs];
        for (const saved of savedLogs) {
          const idx = next.findIndex(
            (l) => l.log_date === saved.log_date && l.site_id === saved.site_id
          );
          if (idx >= 0) next[idx] = saved;
          else next.unshift(saved);
        }
        return { ...prev, siteLogs: next };
      };
      if (useSupabase) setWorkspace(updater);
      else commitLocal(updater);
    }

    if (summaryChanged) {
      await handleSaveSummary(effectiveDate, summaryDraft);
    }

    for (const b of newBlockers) {
      await handleCreateBlocker(b);
    }

    for (const id of resolveIds) {
      await handleUpdateBlockerStatus(id, 'Resolved');
    }

    for (const timer of newTimers) {
      await handleAddCuringTimer(timer);
    }
  };

  const handleSignOut = async () => {
    if (supabase && hasSession) {
      await supabase.auth.signOut();
    }
    setHasSession(false);
    setUserEmail(null);
    setLocalModeForced(false);
    setLoggedOut(true);
  };

  if (!authReady) {
    return (
      <div className="min-h-screen bg-[#F4F6F8] flex items-center justify-center p-4 text-sm text-slate-600">
        Loading workspace…
      </div>
    );
  }

  if (loggedOut || (isSupabaseConfigured && !hasSession && !localModeForced)) {
    return (
      <AuthGate
        onAuthenticated={() => {
          setLocalModeForced(false);
          setLoggedOut(false);
        }}
        onEnterLocalMode={() => {
          setLocalModeForced(true);
          setLoggedOut(false);
        }}
      />
    );
  }

  const activeNavLabel = NAV_ITEMS.find((n) => n.id === activeTab)?.label ?? 'JCG PM Command';

  return (
    <div className="min-h-screen bg-[#F4F6F8] flex">
      {/* Desktop Sidebar */}
      <aside className="hidden lg:flex lg:flex-col w-64 shrink-0 bg-white border-r border-slate-200 sticky top-0 h-screen">
        <div className="h-14 px-5 border-b border-slate-200 flex items-center shrink-0">
          <span className="font-display text-lg font-bold tracking-tight text-slate-900 whitespace-nowrap">
            JCG PM Command
          </span>
        </div>

        <nav aria-label="Primary navigation" className="flex-1 p-3 space-y-1">
          {NAV_ITEMS.map((item) => {
            const Icon = item.icon;
            const active = activeTab === item.id;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => setActiveTab(item.id)}
                aria-current={active ? 'page' : undefined}
                className={`w-full min-h-[44px] px-3.5 rounded-lg flex items-center justify-between gap-2 text-sm font-medium transition-colors cursor-pointer whitespace-nowrap ${
                  active
                    ? 'bg-[#0F172A] text-white'
                    : 'text-slate-700 hover:bg-slate-100 hover:text-slate-900'
                }`}
              >
                <span className="flex items-center gap-2.5 min-w-0 truncate">
                  <Icon className="w-4 h-4 shrink-0" aria-hidden="true" />
                  <span className="truncate">{item.label}</span>
                </span>
                {item.id === 'blockers' && openBlockerCount > 0 && (
                  <span
                    className={`font-mono text-xs tabular-nums ${
                      active ? 'text-[#FB923C]' : 'text-red-700 font-semibold'
                    }`}
                  >
                    {openBlockerCount}
                  </span>
                )}
              </button>
            );
          })}
        </nav>

        <div className="p-4 border-t border-slate-200 space-y-3">
          <PWAInstallButton />

          <div className="text-xs text-slate-500 leading-relaxed">
            {useSupabase ? (
              <p className="truncate" title={userEmail ?? undefined}>
                Synced · {userEmail ?? 'Supabase'}
              </p>
            ) : (
              <p>Local device storage</p>
            )}
          </div>

          {isSupabaseConfigured && !useSupabase && (
            <button
              type="button"
              onClick={() => {
                setLocalModeForced(false);
                setLoggedOut(false);
              }}
              className="w-full min-h-[40px] px-3 rounded-lg bg-[#0F172A] text-white text-xs font-semibold hover:bg-slate-800 inline-flex items-center justify-center cursor-pointer"
            >
              Sign In to Sync
            </button>
          )}

          <button
            type="button"
            onClick={() => setSettingsOpen(true)}
            className="w-full min-h-[40px] px-3 rounded-lg border border-slate-200 text-xs font-medium text-slate-700 hover:bg-slate-50 inline-flex items-center justify-center gap-1.5 cursor-pointer"
          >
            <Settings className="w-3.5 h-3.5" aria-hidden="true" />
            <span>Settings</span>
          </button>

          <button
            type="button"
            onClick={handleSignOut}
            className="w-full min-h-[40px] px-3 rounded-lg border border-slate-200 text-xs font-medium text-slate-700 hover:bg-slate-50 inline-flex items-center justify-center gap-1.5 cursor-pointer"
          >
            <LogOut className="w-3.5 h-3.5" aria-hidden="true" />
            <span>Log Out</span>
          </button>
        </div>
      </aside>

      {/* Main Content Area */}
      <div className="flex-1 min-w-0 flex flex-col">
        {/* Compact Sticky Global Header (<= 56px on mobile) */}
        <header className="sticky top-0 z-30 h-14 bg-white/95 backdrop-blur-sm border-b border-slate-200 px-4 lg:px-6 flex items-center justify-between gap-3">
          <span className="font-display text-lg font-bold tracking-tight text-slate-900 whitespace-nowrap shrink-0 lg:hidden">
            JCG PM Command
          </span>
          <h1 className="hidden lg:block font-display text-xl font-bold text-slate-900 truncate">
            {activeNavLabel}
          </h1>

          <div className="flex items-center gap-2 shrink-0">
            <div className="lg:hidden">
              <PWAInstallButton compact />
            </div>
            <button
              type="button"
              onClick={() => setSpecsOpen(true)}
              className="min-h-[40px] px-3 sm:px-3.5 rounded-lg bg-[#0F172A] text-white text-xs sm:text-sm font-semibold hover:bg-slate-800 transition-colors inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 cursor-pointer focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#EA580C]"
            >
              <BookOpen className="w-4 h-4 text-[#FB923C]" aria-hidden="true" />
              <span>JCG Specs</span>
            </button>
            <button
              type="button"
              onClick={() => setSettingsOpen(true)}
              aria-label="Open Settings"
              title="Settings"
              className="lg:hidden min-w-[40px] min-h-[40px] rounded-lg border border-slate-200 bg-white text-slate-700 hover:bg-slate-50 inline-flex items-center justify-center shrink-0 cursor-pointer focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#EA580C]"
            >
              <Settings className="w-4 h-4" aria-hidden="true" />
            </button>
            <button
              type="button"
              onClick={handleSignOut}
              aria-label="Log out"
              title="Log out"
              className="lg:hidden min-w-[40px] min-h-[40px] rounded-lg border border-slate-200 bg-white text-slate-700 hover:bg-slate-50 inline-flex items-center justify-center shrink-0 cursor-pointer focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#EA580C]"
            >
              <LogOut className="w-4 h-4" aria-hidden="true" />
            </button>
          </div>
        </header>

        <main className="flex-1 w-full max-w-7xl mx-auto px-4 lg:px-6 py-4 lg:py-6 pb-36 lg:pb-24">
          {loading ? (
            <div className="bg-white border border-slate-200 rounded-2xl p-8 text-center text-sm text-slate-600">
              Loading construction logs…
            </div>
          ) : loadError ? (
            <div className="bg-white border border-red-200 rounded-2xl p-6 space-y-3">
              <p className="text-sm font-semibold text-red-800">
                Could not load workspace data: {loadError}
              </p>
              <button
                type="button"
                onClick={loadData}
                className="min-h-[40px] px-4 rounded-lg bg-[#0F172A] text-white text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer"
              >
                <RefreshCw className="w-3.5 h-3.5" aria-hidden="true" />
                <span>Retry</span>
              </button>
            </div>
          ) : (
            <>
              {activeTab === 'routine' && (
                <RoutineTab
                  logDate={logDate}
                  onDateChange={setLogDate}
                  sites={workspace.sites}
                  routineChecks={workspace.routineChecks}
                  dailySummary={currentSummary}
                  siteLogs={workspace.siteLogs}
                  blockers={workspace.blockers}
                  curingTimers={workspace.curingTimers}
                  erpDigest={erpDigest}
                  onToggleRoutine={handleToggleRoutine}
                  onSaveSummary={handleSaveSummary}
                  onOpenBlockers={() => setActiveTab('blockers')}
                  onOpenErp={() => setActiveTab('erp')}
                  onOpenSiteTimers={(siteId) => {
                    setSelectedSiteId(siteId);
                    setSopSubView('timers');
                    setActiveTab('sop');
                  }}
                />
              )}

              {activeTab === 'sop' && (
                <SopTimersTab
                  sites={workspace.sites}
                  selectedSiteId={selectedSiteId}
                  onSelectSiteId={setSelectedSiteId}
                  activeSubView={sopSubView}
                  onSubViewChange={setSopSubView}
                  holdPoints={workspace.holdPoints}
                  curingTimers={workspace.curingTimers}
                  milestones={workspace.milestones}
                  erpDigest={erpDigest}
                  onOpenErp={() => setActiveTab('erp')}
                  onSaveHoldPoint={handleSaveHoldPoint}
                  onAddCuringTimer={handleAddCuringTimer}
                  onToggleCuringTimerCompleted={handleToggleCuringTimerCompleted}
                  onDeleteCuringTimer={handleDeleteCuringTimer}
                  onClearCompletedTimers={() =>
                    handleClearCompletedCuringTimers(selectedSiteId)
                  }
                  onSaveMilestone={handleSaveMilestone}
                />
              )}

              {activeTab === 'blockers' && (
                <BlockersTab
                  logDate={logDate}
                  sites={workspace.sites}
                  blockers={workspace.blockers}
                  onOpenNewBlocker={() => {
                    setBlockerDefaultSiteId(undefined);
                    setBlockerModalOpen(true);
                  }}
                  onUpdateStatus={handleUpdateBlockerStatus}
                  onDeleteBlocker={handleDeleteBlocker}
                  onArchiveBlocker={handleArchiveBlocker}
                  onArchiveResolved={handleArchiveResolvedBlockers}
                  onRestoreBlocker={handleRestoreBlocker}
                />
              )}

              {activeTab === 'erp' && (
                <ErpInsightsTab
                  useSupabase={useSupabase}
                  sites={workspace.sites}
                  logDate={logDate}
                  onApplyActions={handleApplyAiActions}
                  onSnapshotDigest={setErpDigest}
                />
              )}

              {activeTab === 'history' && (
                <HistoryTab
                  sites={workspace.sites}
                  dailySummaries={workspace.dailySummaries}
                  siteLogs={workspace.siteLogs}
                  holdPoints={workspace.holdPoints}
                  onDeleteDailySummary={handleDeleteDailySummary}
                  onDeleteSiteLog={handleDeleteSiteLog}
                  onDeleteHoldPoint={handleDeleteHoldPoint}
                />
              )}
            </>
          )}
        </main>
      </div>

      {/* Mobile Bottom Tab Navigation (64px height + safe area; combined w/ 56px header = 120px <= 15% of 844px) */}
      <nav
        aria-label="Mobile navigation"
        className="lg:hidden fixed bottom-0 left-0 right-0 z-40 bg-white/95 backdrop-blur-md border-t border-slate-200 pb-safe"
      >
        <div className="grid grid-cols-5 h-16">
          {NAV_ITEMS.map((item) => {
            const Icon = item.icon;
            const active = activeTab === item.id;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => setActiveTab(item.id)}
                aria-current={active ? 'page' : undefined}
                className={`relative flex flex-col items-center justify-center gap-0.5 min-h-[44px] cursor-pointer transition-colors ${
                  active ? 'text-[#C2410C]' : 'text-slate-600'
                }`}
              >
                <Icon className="w-5 h-5" aria-hidden="true" />
                <span className="text-[11px] font-medium leading-none tracking-tight">
                  {item.shortLabel}
                </span>
                {item.id === 'blockers' && openBlockerCount > 0 && (
                  <span
                    aria-label={`${openBlockerCount} open blockers`}
                    className="sr-only"
                  >
                    {openBlockerCount} open
                  </span>
                )}
              </button>
            );
          })}
        </div>
      </nav>

      {/* Global JCG Specs Drawer */}
      <JcgSpecsDrawer open={specsOpen} onClose={() => setSpecsOpen(false)} />

      {/* Global Settings Drawer */}
      <SettingsDrawer
        open={settingsOpen}
        useSupabase={useSupabase}
        onClose={() => setSettingsOpen(false)}
      />

      {/* Reusable New Blocker Modal */}
      <BlockerModal
        open={blockerModalOpen}
        sites={workspace.sites}
        defaultSiteId={blockerDefaultSiteId}
        onClose={() => setBlockerModalOpen(false)}
        onSubmit={handleCreateBlocker}
      />

      {/* AI Task & Logbook Helper */}
      {!loading && !loadError && (
        <AiHelperDrawer
          logDate={logDate}
          useSupabase={useSupabase}
          workspace={workspace}
          onApplyActions={handleApplyAiActions}
          onSaveSummary={handleSaveSummary}
        />
      )}

      {/* Offline Connectivity Banner */}
      <OfflineBanner useSupabase={useSupabase} />
    </div>
  );
}
