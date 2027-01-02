import type {
  Blocker,
  DailyRoutineCheck,
  PmDailySummary,
  PmSiteLog,
  Site,
  SiteCuringTimer,
  SiteHoldPoint,
  SiteMilestone,
  WorkspaceData,
} from '../types/database';
import { INITIAL_SITES, MAJOR_MILESTONES } from './jcg-standards';
import { supabase } from './supabase';

const LOCAL_STORAGE_KEY = 'jcg-pm-command-workspace-v1';

function makeId(prefix: string): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID();
  }
  return `${prefix}-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
}

export function createSeedWorkspace(): WorkspaceData {
  const now = new Date().toISOString();
  const sites: Site[] = INITIAL_SITES.map((s) => ({
    id: s.id,
    name: s.name,
    engineer_name: s.engineer_name,
    is_active: true,
    created_at: now,
  }));

  const milestones: SiteMilestone[] = sites.flatMap((site) =>
    MAJOR_MILESTONES.map((m) => ({
      id: `${site.id}-ms-${m.order}`,
      site_id: site.id,
      milestone_order: m.order,
      milestone_name: m.name,
      target_date: null,
      completed_date: null,
      status: 'Pending' as const,
    }))
  );

  return {
    sites,
    routineChecks: [],
    dailySummaries: [],
    siteLogs: [],
    blockers: [],
    holdPoints: [],
    curingTimers: [],
    milestones,
  };
}

export function loadLocalWorkspace(): WorkspaceData {
  try {
    const raw = window.localStorage.getItem(LOCAL_STORAGE_KEY);
    if (!raw) {
      const seed = createSeedWorkspace();
      saveLocalWorkspace(seed);
      return seed;
    }
    const parsed = JSON.parse(raw) as Partial<WorkspaceData>;
    const seed = createSeedWorkspace();
    return {
      sites: Array.isArray(parsed.sites) && parsed.sites.length > 0 ? parsed.sites : seed.sites,
      routineChecks: Array.isArray(parsed.routineChecks) ? parsed.routineChecks : [],
      dailySummaries: Array.isArray(parsed.dailySummaries) ? parsed.dailySummaries : [],
      siteLogs: Array.isArray(parsed.siteLogs) ? parsed.siteLogs : [],
      blockers: Array.isArray(parsed.blockers) ? parsed.blockers : [],
      holdPoints: Array.isArray(parsed.holdPoints) ? parsed.holdPoints : [],
      curingTimers: Array.isArray(parsed.curingTimers) ? parsed.curingTimers : [],
      milestones:
        Array.isArray(parsed.milestones) && parsed.milestones.length > 0
          ? parsed.milestones
          : seed.milestones,
    };
  } catch {
    return createSeedWorkspace();
  }
}

export function saveLocalWorkspace(data: WorkspaceData): void {
  try {
    window.localStorage.setItem(LOCAL_STORAGE_KEY, JSON.stringify(data));
  } catch {
    // Storage quota or privacy mode fallback handled gracefully by caller
  }
}

export async function fetchWorkspace(useSupabase: boolean): Promise<WorkspaceData> {
  if (!useSupabase || !supabase) {
    return loadLocalWorkspace();
  }

  const [
    sitesRes,
    routineRes,
    summaryRes,
    siteLogsRes,
    blockersRes,
    hpRes,
    timersRes,
    milestonesRes,
  ] = await Promise.all([
    supabase.from('sites').select('*').eq('is_active', true).order('name'),
    supabase.from('daily_routine_checks').select('*'),
    supabase.from('pm_daily_summaries').select('*').order('log_date', { ascending: false }),
    supabase.from('pm_site_logs').select('*').order('log_date', { ascending: false }),
    supabase.from('blockers').select('*').order('created_at', { ascending: false }),
    supabase.from('site_hold_points').select('*').order('updated_at', { ascending: false }),
    supabase.from('site_curing_timers').select('*').order('cast_or_start_date', { ascending: true }),
    supabase.from('site_milestones').select('*').order('milestone_order', { ascending: true }),
  ]);

  const firstError =
    sitesRes.error ||
    routineRes.error ||
    summaryRes.error ||
    siteLogsRes.error ||
    blockersRes.error ||
    hpRes.error ||
    timersRes.error ||
    milestonesRes.error;

  if (firstError) {
    throw new Error(firstError.message);
  }

  return {
    sites: (sitesRes.data ?? []) as Site[],
    routineChecks: (routineRes.data ?? []) as DailyRoutineCheck[],
    dailySummaries: (summaryRes.data ?? []) as PmDailySummary[],
    siteLogs: (siteLogsRes.data ?? []) as PmSiteLog[],
    blockers: (blockersRes.data ?? []) as Blocker[],
    holdPoints: (hpRes.data ?? []) as SiteHoldPoint[],
    curingTimers: (timersRes.data ?? []) as SiteCuringTimer[],
    milestones: (milestonesRes.data ?? []) as SiteMilestone[],
  };
}

export async function upsertRoutineCheck(
  useSupabase: boolean,
  record: Omit<DailyRoutineCheck, 'id' | 'updated_at'>
): Promise<DailyRoutineCheck> {
  const updated_at = new Date().toISOString();
  if (!useSupabase || !supabase) {
    return { id: `${record.log_date}-${record.item_key}`, ...record, updated_at };
  }
  const { data, error } = await supabase
    .from('daily_routine_checks')
    .upsert({ ...record, updated_at }, { onConflict: 'log_date,item_key' })
    .select()
    .single();
  if (error) throw new Error(error.message);
  return data as DailyRoutineCheck;
}

export async function upsertDailySummary(
  useSupabase: boolean,
  record: Omit<PmDailySummary, 'id' | 'updated_at'>
): Promise<PmDailySummary> {
  const updated_at = new Date().toISOString();
  if (!useSupabase || !supabase) {
    return { id: `summary-${record.log_date}`, ...record, updated_at };
  }
  const { data, error } = await supabase
    .from('pm_daily_summaries')
    .upsert({ ...record, updated_at }, { onConflict: 'log_date' })
    .select()
    .single();
  if (error) throw new Error(error.message);
  return data as PmDailySummary;
}

export async function deleteDailySummary(
  useSupabase: boolean,
  logDate: string
): Promise<void> {
  if (useSupabase && supabase) {
    const { error } = await supabase
      .from('pm_daily_summaries')
      .delete()
      .eq('log_date', logDate);
    if (error) throw new Error(error.message);
  }
}

export async function upsertSiteLog(
  useSupabase: boolean,
  record: Omit<PmSiteLog, 'id' | 'updated_at'>
): Promise<PmSiteLog> {
  const updated_at = new Date().toISOString();
  if (!useSupabase || !supabase) {
    return { id: `sitelog-${record.log_date}-${record.site_id}`, ...record, updated_at };
  }
  const { data, error } = await supabase
    .from('pm_site_logs')
    .upsert({ ...record, updated_at }, { onConflict: 'log_date,site_id' })
    .select()
    .single();
  if (error) throw new Error(error.message);
  return data as PmSiteLog;
}

export async function deleteSiteLog(
  useSupabase: boolean,
  logDate: string,
  siteId: string
): Promise<void> {
  if (useSupabase && supabase) {
    const { error } = await supabase
      .from('pm_site_logs')
      .delete()
      .eq('log_date', logDate)
      .eq('site_id', siteId);
    if (error) throw new Error(error.message);
  }
}

export async function insertBlocker(
  useSupabase: boolean,
  record: Omit<Blocker, 'id' | 'created_at' | 'resolved_at'>
): Promise<Blocker> {
  const created_at = new Date().toISOString();
  if (!useSupabase || !supabase) {
    return {
      id: makeId('blk'),
      ...record,
      created_at,
      resolved_at: record.status === 'Resolved' ? created_at : null,
    };
  }
  const { data, error } = await supabase
    .from('blockers')
    .insert({
      ...record,
      created_at,
      resolved_at: record.status === 'Resolved' ? created_at : null,
    })
    .select()
    .single();
  if (error) throw new Error(error.message);
  return data as Blocker;
}

export async function updateBlockerStatus(
  useSupabase: boolean,
  id: string,
  status: Blocker['status']
): Promise<{ status: Blocker['status']; resolved_at: string | null }> {
  const resolved_at = status === 'Resolved' ? new Date().toISOString() : null;
  if (useSupabase && supabase) {
    const { error } = await supabase
      .from('blockers')
      .update({ status, resolved_at })
      .eq('id', id);
    if (error) throw new Error(error.message);
  }
  return { status, resolved_at };
}

export async function deleteBlocker(useSupabase: boolean, id: string): Promise<void> {
  if (useSupabase && supabase) {
    const { error } = await supabase.from('blockers').delete().eq('id', id);
    if (error) throw new Error(error.message);
  }
}

export async function deleteResolvedBlockers(useSupabase: boolean): Promise<void> {
  if (useSupabase && supabase) {
    const { error } = await supabase.from('blockers').delete().eq('status', 'Resolved');
    if (error) throw new Error(error.message);
  }
}

function normalizeBlockerArchiveError(err: { code?: string; message?: string }): Error {
  const msg = err.message || 'Could not update blocker archive status.';
  if (err.code === '42703' || /archived_at/i.test(msg)) {
    return new Error(
      'Blocker archiving requires running supabase/migrations/20270102_blocker_archive.sql in Supabase SQL Editor.'
    );
  }
  return new Error(msg);
}

export async function archiveBlocker(
  useSupabase: boolean,
  id: string
): Promise<string> {
  const archived_at = new Date().toISOString();
  if (useSupabase && supabase) {
    const { error } = await supabase
      .from('blockers')
      .update({ archived_at })
      .eq('id', id);
    if (error) throw normalizeBlockerArchiveError(error);
  }
  return archived_at;
}

export async function archiveResolvedBlockers(useSupabase: boolean): Promise<string> {
  const archived_at = new Date().toISOString();
  if (useSupabase && supabase) {
    const { error } = await supabase
      .from('blockers')
      .update({ archived_at })
      .eq('status', 'Resolved')
      .is('archived_at', null);
    if (error) throw normalizeBlockerArchiveError(error);
  }
  return archived_at;
}

export async function restoreArchivedBlocker(
  useSupabase: boolean,
  id: string
): Promise<void> {
  if (useSupabase && supabase) {
    const { error } = await supabase
      .from('blockers')
      .update({ archived_at: null })
      .eq('id', id);
    if (error) throw normalizeBlockerArchiveError(error);
  }
}

export async function upsertHoldPoint(
  useSupabase: boolean,
  record: Omit<SiteHoldPoint, 'id' | 'updated_at'>
): Promise<SiteHoldPoint> {
  const updated_at = new Date().toISOString();
  if (!useSupabase || !supabase) {
    return {
      id: `hp-${record.site_id}-${record.hp_code}-${record.floor_or_stage}`,
      ...record,
      updated_at,
    };
  }
  const { data, error } = await supabase
    .from('site_hold_points')
    .upsert({ ...record, updated_at }, { onConflict: 'site_id,hp_code,floor_or_stage' })
    .select()
    .single();
  if (error) throw new Error(error.message);
  return data as SiteHoldPoint;
}

export async function deleteHoldPoint(useSupabase: boolean, id: string): Promise<void> {
  if (useSupabase && supabase) {
    const { error } = await supabase.from('site_hold_points').delete().eq('id', id);
    if (error) throw new Error(error.message);
  }
}

export async function insertCuringTimer(
  useSupabase: boolean,
  record: Omit<SiteCuringTimer, 'id' | 'created_at'>
): Promise<SiteCuringTimer> {
  const created_at = new Date().toISOString();
  if (!useSupabase || !supabase) {
    return { id: makeId('cur'), ...record, created_at };
  }
  const { data, error } = await supabase
    .from('site_curing_timers')
    .insert({ ...record, created_at })
    .select()
    .single();
  if (error) throw new Error(error.message);
  return data as SiteCuringTimer;
}

export async function updateCuringTimerCompleted(
  useSupabase: boolean,
  id: string,
  completed: boolean
): Promise<void> {
  if (useSupabase && supabase) {
    const { error } = await supabase
      .from('site_curing_timers')
      .update({ completed })
      .eq('id', id);
    if (error) throw new Error(error.message);
  }
}

export async function deleteCuringTimer(useSupabase: boolean, id: string): Promise<void> {
  if (useSupabase && supabase) {
    const { error } = await supabase.from('site_curing_timers').delete().eq('id', id);
    if (error) throw new Error(error.message);
  }
}

export async function deleteCompletedCuringTimers(
  useSupabase: boolean,
  siteId?: string
): Promise<void> {
  if (useSupabase && supabase) {
    let query = supabase.from('site_curing_timers').delete().eq('completed', true);
    if (siteId) {
      query = query.eq('site_id', siteId);
    }
    const { error } = await query;
    if (error) throw new Error(error.message);
  }
}

export async function upsertMilestone(
  useSupabase: boolean,
  record: Omit<SiteMilestone, 'id'>
): Promise<SiteMilestone> {
  if (!useSupabase || !supabase) {
    return {
      id: `${record.site_id}-ms-${record.milestone_order}`,
      ...record,
    };
  }
  const { data, error } = await supabase
    .from('site_milestones')
    .upsert(record, { onConflict: 'site_id,milestone_order' })
    .select()
    .single();
  if (error) throw new Error(error.message);
  return data as SiteMilestone;
}
