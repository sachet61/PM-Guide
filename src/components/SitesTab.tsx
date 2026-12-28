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
  EngineerName,
  FocusTag,
  PmSiteLog,
  SaveState,
  Site,
} from '../types/database';
import { SaveIndicator } from './SaveIndicator';

interface SitesTabProps {
  logDate: string;
  sites: Site[];
  siteLogs: PmSiteLog[];
  blockers: Blocker[];
  onSaveSiteLog: (
    siteId: string,
    patch: Partial<Omit<PmSiteLog, 'id' | 'log_date' | 'site_id' | 'updated_at'>>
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
  onAddBlocker: () => void;
  onOpenSop: () => void;
  logDate: string;
}

function SiteCard({
  site,
  log,
  openBlockerCount,
  onSave,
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

        {/* 6 Fast 1-Tap Toggle Buttons */}
        <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-2">
          {SITE_TOGGLE_FIELDS.map((field) => {
            const active = Boolean(log?.[field.key]);
            return (
              <button
                key={field.key}
                type="button"
                aria-pressed={active}
                onClick={() => handleToggle(field.key)}
                className={`min-h-[44px] px-2.5 rounded-lg border text-xs font-semibold transition-colors whitespace-nowrap truncate cursor-pointer focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-[#EA580C] ${
                  active
                    ? 'bg-emerald-700 border-emerald-700 text-white'
                    : 'bg-slate-50 border-slate-200 text-slate-700 hover:border-slate-400 hover:bg-white'
                }`}
              >
                {active ? `✓ ${field.label}` : field.label}
              </button>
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
  onSaveSiteLog,
  onAddBlockerForSite,
  onOpenSopForSite,
}: SitesTabProps) {
  const [engineerFilter, setEngineerFilter] = useState<'All' | EngineerName>('All');
  const [incompleteOnly, setIncompleteOnly] = useState(false);
  const [search, setSearch] = useState('');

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
                    onAddBlocker={() => onAddBlockerForSite(site.id)}
                    onOpenSop={() => onOpenSopForSite(site.id)}
                  />
                ))}
              </div>
            </section>
          ))}
        </div>
      )}
    </div>
  );
}
