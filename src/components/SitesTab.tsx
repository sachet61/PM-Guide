import {
  ArrowRight,
  ChevronDown,
  ChevronUp,
  Plus,
  Search,
} from 'lucide-react';
import { useEffect, useMemo, useRef, useState } from 'react';
import { countSiteChecks, isSiteIncomplete } from '../lib/domain-utils';
import {
  ENGINEERS,
  FOCUS_TAGS,
  SITE_TOGGLE_FIELDS,
  type SiteToggleKey,
} from '../lib/jcg-standards';
import type {
  Blocker,
  DailyRoutineCheck,
  EngineerName,
  FocusTag,
  PmSiteLog,
  SaveState,
  Site,
} from '../types/database';
import { SaveIndicator } from './SaveIndicator';
import { SiteCheckSheetModal } from './SiteCheckSheetModal';

const LONG_PRESS_MS = 480;
const MOVE_CANCEL_PX = 10;

interface LongPressCheckButtonProps {
  label: string;
  active: boolean;
  onShortTap: () => void;
  onLongPress: () => void;
}

function LongPressCheckButton({
  label,
  active,
  onShortTap,
  onLongPress,
}: LongPressCheckButtonProps) {
  const timerRef = useRef<number | null>(null);
  const startPosRef = useRef<{ x: number; y: number } | null>(null);
  const suppressClickRef = useRef(false);
  const [holding, setHolding] = useState(false);

  const clearTimer = () => {
    if (timerRef.current !== null) {
      window.clearTimeout(timerRef.current);
      timerRef.current = null;
    }
    startPosRef.current = null;
    setHolding(false);
  };

  useEffect(() => {
    return () => {
      if (timerRef.current !== null) {
        window.clearTimeout(timerRef.current);
      }
    };
  }, []);

  const handlePointerDown = (e: React.PointerEvent<HTMLButtonElement>) => {
    if (e.button !== 0 && e.pointerType === 'mouse') return;
    suppressClickRef.current = false;
    startPosRef.current = { x: e.clientX, y: e.clientY };
    setHolding(true);
    timerRef.current = window.setTimeout(() => {
      timerRef.current = null;
      startPosRef.current = null;
      suppressClickRef.current = true;
      setHolding(false);
      if (typeof navigator !== 'undefined' && typeof navigator.vibrate === 'function') {
        navigator.vibrate(25);
      }
      onLongPress();
    }, LONG_PRESS_MS);
  };

  const handlePointerMove = (e: React.PointerEvent<HTMLButtonElement>) => {
    if (!startPosRef.current || timerRef.current === null) return;
    const dx = e.clientX - startPosRef.current.x;
    const dy = e.clientY - startPosRef.current.y;
    if (Math.hypot(dx, dy) > MOVE_CANCEL_PX) {
      suppressClickRef.current = true;
      clearTimer();
    }
  };

  const handleClick = (e: React.MouseEvent<HTMLButtonElement>) => {
    if (suppressClickRef.current) {
      e.preventDefault();
      e.stopPropagation();
      suppressClickRef.current = false;
      return;
    }
    onShortTap();
  };

  return (
    <button
      type="button"
      aria-pressed={active}
      onPointerDown={handlePointerDown}
      onPointerMove={handlePointerMove}
      onPointerUp={clearTimer}
      onPointerCancel={clearTimer}
      onPointerLeave={clearTimer}
      onClick={handleClick}
      onContextMenu={(e) => e.preventDefault()}
      className={`min-h-[44px] px-2.5 rounded-lg border text-xs font-semibold transition-all duration-150 whitespace-nowrap truncate cursor-pointer select-none touch-manipulation focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-[#EA580C] ${
        holding ? 'scale-[0.97]' : ''
      } ${
        active
          ? 'bg-emerald-700 border-emerald-700 text-white'
          : 'bg-slate-50 border-slate-200 text-slate-700 hover:border-slate-400 hover:bg-white'
      }`}
    >
      {active ? `✓ ${label}` : label}
    </button>
  );
}

interface SitesTabProps {
  logDate: string;
  sites: Site[];
  siteLogs: PmSiteLog[];
  blockers: Blocker[];
  routineChecks: DailyRoutineCheck[];
  onSaveSiteLog: (
    siteId: string,
    patch: Partial<Omit<PmSiteLog, 'id' | 'log_date' | 'site_id' | 'updated_at'>>
  ) => Promise<void>;
  onToggleSiteRoutineItem: (
    siteId: string,
    checkKey: SiteToggleKey,
    blockName: string,
    itemKey: string,
    completed: boolean
  ) => Promise<void>;
  onAddBlockerForSite: (siteId: string) => void;
  onOpenSopForSite: (siteId: string) => void;
}

interface SiteCardProps {
  site: Site;
  log: PmSiteLog | undefined;
  openBlockerCount: number;
  onSave: (
    patch: Partial<Omit<PmSiteLog, 'id' | 'log_date' | 'site_id' | 'updated_at'>>
  ) => Promise<void>;
  onOpenChecklist: (checkKey: SiteToggleKey) => void;
  onAddBlocker: () => void;
  onOpenSop: () => void;
  logDate: string;
}

function SiteCard({
  site,
  log,
  openBlockerCount,
  onSave,
  onOpenChecklist,
  onAddBlocker,
  onOpenSop,
  logDate,
}: SiteCardProps) {
  const [expanded, setExpanded] = useState(false);
  const [pmNote, setPmNote] = useState(log?.pm_log_note ?? '');
  const [auditNote, setAuditNote] = useState(log?.audit_or_transfer_note ?? '');
  const [saveState, setSaveState] = useState<SaveState>('idle');
  const debounceRef = useRef<number | null>(null);
  const lastKeyRef = useRef(`${logDate}-${site.id}`);

  useEffect(() => {
    const key = `${logDate}-${site.id}`;
    if (lastKeyRef.current !== key) {
      lastKeyRef.current = key;
      setPmNote(log?.pm_log_note ?? '');
      setAuditNote(log?.audit_or_transfer_note ?? '');
      setSaveState('idle');
    }
  }, [logDate, site.id, log]);

  useEffect(() => {
    return () => {
      if (debounceRef.current) window.clearTimeout(debounceRef.current);
    };
  }, []);

  const scheduleTextSave = (nextPm: string, nextAudit: string) => {
    setSaveState('saving');
    if (debounceRef.current) window.clearTimeout(debounceRef.current);
    debounceRef.current = window.setTimeout(async () => {
      try {
        await onSave({
          pm_log_note: nextPm,
          audit_or_transfer_note: nextAudit,
        });
        setSaveState('saved');
      } catch {
        setSaveState('error');
      }
    }, 500);
  };

  const handleToggle = async (key: SiteToggleKey) => {
    const current = Boolean(log?.[key]);
    setSaveState('saving');
    try {
      await onSave({ [key]: !current });
      setSaveState('saved');
    } catch {
      setSaveState('error');
    }
  };

  const handleFocusChange = async (focus: FocusTag) => {
    setSaveState('saving');
    try {
      await onSave({ focus_tag: focus });
      setSaveState('saved');
    } catch {
      setSaveState('error');
    }
  };

  const checksDone = countSiteChecks(log);
  const focusTag: FocusTag = log?.focus_tag ?? 'Normal';

  return (
    <article className="bg-white border border-slate-200 rounded-2xl overflow-hidden">
      <div className="p-4 space-y-3.5">
        {/* Card Header */}
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="min-w-0">
            <h3 className="text-lg font-bold text-slate-900 leading-tight">{site.name}</h3>
            <p className="mt-0.5 text-xs text-slate-600 tabular-nums">
              {site.engineer_name}
              <span className="mx-1.5 text-slate-400" aria-hidden="true">
                ·
              </span>
              {checksDone}/6 checks
              {openBlockerCount > 0 && (
                <>
                  <span className="mx-1.5 text-slate-400" aria-hidden="true">
                    ·
                  </span>
                  <span className="font-semibold text-red-700">
                    {openBlockerCount} {openBlockerCount === 1 ? 'blocker' : 'blockers'}
                  </span>
                </>
              )}
            </p>
          </div>

          <div className="flex items-center gap-2 shrink-0">
            <SaveIndicator state={saveState} />
            <label htmlFor={`focus-${site.id}`} className="sr-only">
              Focus tag for {site.name}
            </label>
            <select
              id={`focus-${site.id}`}
              value={focusTag}
              onChange={(e) => handleFocusChange(e.target.value as FocusTag)}
              className={`min-h-[38px] rounded-lg border px-2.5 text-xs font-semibold cursor-pointer focus:outline-none focus:ring-2 focus:ring-[#EA580C]/30 ${
                focusTag === 'Blocked'
                  ? 'border-red-300 bg-red-50 text-red-800'
                  : focusTag === 'Dhalan'
                    ? 'border-amber-300 bg-amber-50 text-amber-900'
                    : focusTag === 'Testing' || focusTag === 'Mobilization'
                      ? 'border-slate-300 bg-slate-100 text-slate-900'
                      : 'border-slate-200 bg-white text-slate-700'
              }`}
            >
              {FOCUS_TAGS.map((tag) => (
                <option key={tag} value={tag}>
                  {tag}
                </option>
              ))}
            </select>
          </div>
        </div>

        {/* 6 Fast 1-Tap Toggle Buttons (Hold ~480ms for checklist) */}
        <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-2">
          {SITE_TOGGLE_FIELDS.map((field) => {
            const active = Boolean(log?.[field.key]);
            return (
              <LongPressCheckButton
                key={field.key}
                label={field.label}
                active={active}
                onShortTap={() => handleToggle(field.key)}
                onLongPress={() => onOpenChecklist(field.key)}
              />
            );
          })}
        </div>

        {/* Expand Toggle & Quick Actions */}
        <div className="flex flex-wrap items-center justify-between gap-2 pt-1 border-t border-slate-100">
          <button
            type="button"
            onClick={() => setExpanded((prev) => !prev)}
            aria-expanded={expanded}
            className="min-h-[40px] inline-flex items-center gap-1.5 text-xs font-semibold text-slate-800 hover:text-[#C2410C] cursor-pointer"
          >
            {expanded ? (
              <ChevronUp className="w-4 h-4" aria-hidden="true" />
            ) : (
              <ChevronDown className="w-4 h-4" aria-hidden="true" />
            )}
            <span>
              {expanded
                ? 'Hide Log Notes'
                : pmNote || auditNote
                  ? 'Edit Site Log & Transfer Notes'
                  : 'Add Site Log & Transfer Notes'}
            </span>
          </button>

          <div className="flex items-center gap-3">
            <button
              type="button"
              onClick={onAddBlocker}
              className="min-h-[40px] inline-flex items-center gap-1 text-xs font-semibold text-[#C2410C] hover:underline whitespace-nowrap cursor-pointer"
            >
              <Plus className="w-3.5 h-3.5" aria-hidden="true" />
              <span>Add Blocker</span>
            </button>
            <button
              type="button"
              onClick={onOpenSop}
              className="min-h-[40px] inline-flex items-center gap-1 text-xs font-semibold text-slate-900 hover:text-[#C2410C] whitespace-nowrap cursor-pointer"
            >
              <span>Open SOP &amp; Timers</span>
              <ArrowRight className="w-3.5 h-3.5" aria-hidden="true" />
            </button>
          </div>
        </div>
      </div>

      {/* Expandable Log Section */}
      {expanded && (
        <div className="px-4 pb-4 pt-3 bg-slate-50 border-t border-slate-200 grid grid-cols-1 md:grid-cols-2 gap-4">
          <div>
            <label
              htmlFor={`pm-log-${site.id}`}
              className="block text-xs font-semibold text-slate-700 mb-1.5"
            >
              Today&apos;s PM Site Log &amp; Instructions Given
            </label>
            <textarea
              id={`pm-log-${site.id}`}
              rows={3}
              value={pmNote}
              onChange={(e) => {
                const v = e.target.value;
                setPmNote(v);
                scheduleTextSave(v, auditNote);
              }}
              placeholder='e.g., Checked wall shift 4" inside; instructed Govinda dai to start 3-floor electrical'
              className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900 placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-[#EA580C]/30 focus:border-[#EA580C]"
            />
          </div>

          <div>
            <label
              htmlFor={`audit-log-${site.id}`}
              className="block text-xs font-semibold text-slate-700 mb-1.5"
            >
              Bill Audit / Inter-Site Material Transfer Note
            </label>
            <textarea
              id={`audit-log-${site.id}`}
              rows={3}
              value={auditNote}
              onChange={(e) => {
                const v = e.target.value;
                setAuditNote(v);
                scheduleTextSave(pmNote, v);
              }}
              placeholder='e.g., Shifted 1000L drum & 3" pipes from Loha Chowk to Bhaisepati'
              className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900 placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-[#EA580C]/30 focus:border-[#EA580C]"
            />
          </div>
        </div>
      )}
    </article>
  );
}

export function SitesTab({
  logDate,
  sites,
  siteLogs,
  blockers,
  routineChecks,
  onSaveSiteLog,
  onToggleSiteRoutineItem,
  onAddBlockerForSite,
  onOpenSopForSite,
}: SitesTabProps) {
  const [engineerFilter, setEngineerFilter] = useState<'All' | EngineerName>('All');
  const [incompleteOnly, setIncompleteOnly] = useState(false);
  const [search, setSearch] = useState('');
  const [activeSheet, setActiveSheet] = useState<{
    siteId: string;
    checkKey: SiteToggleKey;
  } | null>(null);
  const [sheetSaveState, setSheetSaveState] = useState<SaveState>('idle');

  const activeSheetSite = useMemo(
    () => (activeSheet ? sites.find((s) => s.id === activeSheet.siteId) ?? null : null),
    [activeSheet, sites]
  );

  const logMap = useMemo(() => {
    const map = new Map<string, PmSiteLog>();
    for (const l of siteLogs) {
      if (l.log_date === logDate) map.set(l.site_id, l);
    }
    return map;
  }, [siteLogs, logDate]);

  const blockerCountMap = useMemo(() => {
    const map = new Map<string, number>();
    for (const b of blockers) {
      if (b.status === 'Open' || b.status === 'In Progress') {
        map.set(b.site_id, (map.get(b.site_id) ?? 0) + 1);
      }
    }
    return map;
  }, [blockers]);

  const filteredSites = useMemo(() => {
    const q = search.trim().toLowerCase();
    return sites.filter((site) => {
      if (engineerFilter !== 'All' && site.engineer_name !== engineerFilter) {
        return false;
      }
      if (incompleteOnly && !isSiteIncomplete(logMap.get(site.id))) {
        return false;
      }
      if (
        q &&
        !site.name.toLowerCase().includes(q) &&
        !site.engineer_name.toLowerCase().includes(q)
      ) {
        return false;
      }
      return true;
    });
  }, [sites, engineerFilter, incompleteOnly, search, logMap]);

  const groupedByEngineer = useMemo(() => {
    return ENGINEERS.map((eng) => ({
      engineer: eng,
      sites: filteredSites.filter((s) => s.engineer_name === eng),
    })).filter((g) => g.sites.length > 0);
  }, [filteredSites]);

  const fullyDoneSites = sites.filter((s) => !isSiteIncomplete(logMap.get(s.id))).length;

  return (
    <div className="space-y-5">
      {/* Filter Toolbar */}
      <section className="bg-white border border-slate-200 rounded-2xl p-4 space-y-3">
        <div className="flex flex-col md:flex-row md:items-center justify-between gap-3">
          {/* Engineer Filter Buttons */}
          <div className="flex items-center gap-1.5 overflow-x-auto pb-1 md:pb-0">
            {(['All', ...ENGINEERS] as const).map((eng) => {
              const active = engineerFilter === eng;
              return (
                <button
                  key={eng}
                  type="button"
                  aria-pressed={active}
                  onClick={() => setEngineerFilter(eng)}
                  className={`min-h-[40px] px-3.5 rounded-lg text-xs font-semibold whitespace-nowrap shrink-0 transition-colors cursor-pointer ${
                    active
                      ? 'bg-[#0F172A] text-white'
                      : 'bg-slate-100 text-slate-700 hover:bg-slate-200'
                  }`}
                >
                  {eng}
                </button>
              );
            })}
          </div>

          <div className="flex items-center gap-3 shrink-0">
            <button
              type="button"
              aria-pressed={incompleteOnly}
              onClick={() => setIncompleteOnly((prev) => !prev)}
              className={`min-h-[40px] px-3.5 rounded-lg border text-xs font-semibold whitespace-nowrap shrink-0 transition-colors cursor-pointer ${
                incompleteOnly
                  ? 'bg-[#EA580C] border-[#EA580C] text-white'
                  : 'bg-white border-slate-300 text-slate-700 hover:bg-slate-50'
              }`}
            >
              Incomplete Today
            </button>
            <span className="text-xs text-slate-600 tabular-nums whitespace-nowrap">
              {fullyDoneSites}/{sites.length} complete
            </span>
          </div>
        </div>

        <p className="text-xs text-slate-500">
          Tap any check to toggle · Hold a check button (~0.5s) to open its required routine checklist.
        </p>

        <div className="relative">
          <Search
            className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none"
            aria-hidden="true"
          />
          <label htmlFor="sites-search" className="sr-only">
            Search sites or engineer name
          </label>
          <input
            id="sites-search"
            type="search"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Search site or engineer…"
            className="w-full min-h-[44px] rounded-lg border border-slate-300 pl-10 pr-4 text-sm text-slate-900 placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-[#EA580C]/30 focus:border-[#EA580C]"
          />
        </div>
      </section>

      {/* Grouped Site Cards */}
      {groupedByEngineer.length === 0 ? (
        <div className="bg-white border border-slate-200 rounded-2xl p-8 text-center">
          <p className="text-sm font-semibold text-slate-800">No matching sites found.</p>
          <p className="mt-1 text-xs text-slate-500">
            Clear your search or filter to see all {sites.length} active sites.
          </p>
        </div>
      ) : (
        <div className="space-y-7">
          {groupedByEngineer.map((group) => (
            <section key={group.engineer} className="space-y-3">
              <div className="flex items-baseline justify-between px-1">
                <h2 className="text-base font-bold text-slate-900">{group.engineer}</h2>
                <span className="text-xs text-slate-600 tabular-nums">
                  {group.sites.length} {group.sites.length === 1 ? 'site' : 'sites'}
                </span>
              </div>
              <div className="space-y-3">
                {group.sites.map((site) => (
                  <SiteCard
                    key={site.id}
                    site={site}
                    logDate={logDate}
                    log={logMap.get(site.id)}
                    openBlockerCount={blockerCountMap.get(site.id) ?? 0}
                    onSave={(patch) => onSaveSiteLog(site.id, patch)}
                    onOpenChecklist={(checkKey) => {
                      setSheetSaveState('idle');
                      setActiveSheet({ siteId: site.id, checkKey });
                    }}
                    onAddBlocker={() => onAddBlockerForSite(site.id)}
                    onOpenSop={() => onOpenSopForSite(site.id)}
                  />
                ))}
              </div>
            </section>
          ))}
        </div>
      )}

      <SiteCheckSheetModal
        open={Boolean(activeSheet && activeSheetSite)}
        site={activeSheetSite}
        checkKey={activeSheet?.checkKey ?? null}
        logDate={logDate}
        routineChecks={routineChecks}
        saveState={sheetSaveState}
        onToggleItem={async (siteId, checkKey, blockName, itemKey, completed) => {
          setSheetSaveState('saving');
          try {
            await onToggleSiteRoutineItem(siteId, checkKey, blockName, itemKey, completed);
            setSheetSaveState('saved');
          } catch {
            setSheetSaveState('error');
          }
        }}
        onMarkComplete={async (siteId, checkKey) => {
          await onSaveSiteLog(siteId, { [checkKey]: true });
        }}
        onClose={() => setActiveSheet(null)}
      />
    </div>
  );
}
