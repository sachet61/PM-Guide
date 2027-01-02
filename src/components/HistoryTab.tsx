import { CheckCircle2, FileText, Loader2, Search, Trash2 } from 'lucide-react';
import { useMemo, useState } from 'react';
import { countSiteChecks, formatDateShort } from '../lib/domain-utils';
import type {
  PmDailySummary,
  PmSiteLog,
  Site,
  SiteHoldPoint,
} from '../types/database';

interface HistoryTabProps {
  sites: Site[];
  dailySummaries: PmDailySummary[];
  siteLogs: PmSiteLog[];
  holdPoints: SiteHoldPoint[];
  onDeleteDailySummary?: (logDate: string) => Promise<void>;
  onDeleteSiteLog?: (logDate: string, siteId: string) => Promise<void>;
  onDeleteHoldPoint?: (id: string) => Promise<void>;
}

interface TimelineEntry {
  id: string;
  date: string;
  kind: 'summary' | 'site-log' | 'hold-point';
  title: string;
  subtitle: string;
  body: string;
  extra?: string;
  siteId?: string;
  holdPointId?: string;
}

export function HistoryTab({
  sites,
  dailySummaries,
  siteLogs,
  holdPoints,
  onDeleteDailySummary,
  onDeleteSiteLog,
  onDeleteHoldPoint,
}: HistoryTabProps) {
  const [search, setSearch] = useState('');
  const [siteFilter, setSiteFilter] = useState('All');
  const [dateFilter, setDateFilter] = useState('');
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);
  const [deletingId, setDeletingId] = useState<string | null>(null);

  const siteMap = useMemo(() => new Map(sites.map((s) => [s.id, s])), [sites]);

  const entries = useMemo<TimelineEntry[]>(() => {
    const list: TimelineEntry[] = [];

    for (const s of dailySummaries) {
      if (
        !s.general_log.trim() &&
        !s.ceo_simon_sync_notes.trim() &&
        !s.tomorrow_priorities.trim()
      ) {
        continue;
      }
      const parts = [
        s.general_log.trim() ? `General: ${s.general_log.trim()}` : '',
        s.ceo_simon_sync_notes.trim()
          ? `CEO/Simon Sync: ${s.ceo_simon_sync_notes.trim()}`
          : '',
        s.tomorrow_priorities.trim()
          ? `Next-Day Priorities: ${s.tomorrow_priorities.trim()}`
          : '',
      ].filter(Boolean);
      list.push({
        id: `sum-${s.log_date}`,
        date: s.log_date,
        kind: 'summary',
        title: 'Daily PM Summary',
        subtitle: formatDateShort(s.log_date),
        body: parts.join('\n'),
      });
    }

    for (const l of siteLogs) {
      if (!l.pm_log_note.trim() && !l.audit_or_transfer_note.trim()) continue;
      const site = siteMap.get(l.site_id);
      const checks = countSiteChecks(l);
      list.push({
        id: `log-${l.log_date}-${l.site_id}`,
        date: l.log_date,
        kind: 'site-log',
        siteId: l.site_id,
        title: `${site?.name ?? 'Site'} — Site Log`,
        subtitle: `Legacy (Read-only) · ${site?.engineer_name ?? ''} · ${checks}/6 checks${
          l.focus_tag !== 'Normal' ? ` · ${l.focus_tag}` : ''
        }`,
        body: l.pm_log_note.trim(),
        extra: l.audit_or_transfer_note.trim()
          ? `Audit / Transfer: ${l.audit_or_transfer_note.trim()}`
          : undefined,
      });
    }

    for (const hp of holdPoints) {
      if (hp.status !== 'Approved' && !hp.pm_notes.trim()) continue;
      const site = siteMap.get(hp.site_id);
      const dateISO = hp.approved_at || hp.updated_at.slice(0, 10);
      list.push({
        id: `hp-${hp.id}`,
        date: dateISO,
        kind: 'hold-point',
        siteId: hp.site_id,
        holdPointId: hp.id,
        title: `${site?.name ?? 'Site'} — ${hp.hp_code} (${hp.floor_or_stage})`,
        subtitle: `${hp.status}${hp.photos_verified ? ' · Photos verified' : ''}`,
        body: hp.pm_notes.trim() || 'Approved without additional notes.',
      });
    }

    return list.sort((a, b) => b.date.localeCompare(a.date));
  }, [dailySummaries, siteLogs, holdPoints, siteMap]);

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return entries.filter((item) => {
      if (dateFilter && item.date !== dateFilter) return false;
      if (siteFilter !== 'All' && item.siteId !== siteFilter) return false;
      if (
        q &&
        !item.title.toLowerCase().includes(q) &&
        !item.body.toLowerCase().includes(q) &&
        !(item.extra ?? '').toLowerCase().includes(q)
      ) {
        return false;
      }
      return true;
    });
  }, [entries, search, siteFilter, dateFilter]);

  const groupedByDate = useMemo(() => {
    const map = new Map<string, TimelineEntry[]>();
    for (const item of filtered) {
      const arr = map.get(item.date) ?? [];
      arr.push(item);
      map.set(item.date, arr);
    }
    return Array.from(map.entries()).sort((a, b) => b[0].localeCompare(a[0]));
  }, [filtered]);

  const canDeleteEntry = (item: TimelineEntry) => {
    if (item.kind === 'summary') return Boolean(onDeleteDailySummary);
    if (item.kind === 'site-log') return Boolean(onDeleteSiteLog && item.siteId);
    return Boolean(onDeleteHoldPoint && item.holdPointId);
  };

  const handleConfirmDelete = async (item: TimelineEntry) => {
    if (deletingId) return;
    setDeletingId(item.id);
    try {
      if (item.kind === 'summary' && onDeleteDailySummary) {
        await onDeleteDailySummary(item.date);
      } else if (item.kind === 'site-log' && onDeleteSiteLog && item.siteId) {
        await onDeleteSiteLog(item.date, item.siteId);
      } else if (item.kind === 'hold-point' && onDeleteHoldPoint && item.holdPointId) {
        await onDeleteHoldPoint(item.holdPointId);
      }
      setConfirmDeleteId(null);
    } finally {
      setDeletingId(null);
    }
  };

  return (
    <div className="space-y-5">
      <section className="bg-white border border-slate-200 rounded-2xl p-4 sm:p-5 space-y-3">
        <div className="flex items-center justify-between gap-3">
          <div>
            <h2 className="text-lg font-bold text-slate-900">History &amp; Search</h2>
            <p className="text-xs text-slate-600 tabular-nums">
              {filtered.length} recorded {filtered.length === 1 ? 'entry' : 'entries'} across daily summaries, site logs, and hold points
            </p>
          </div>
          {(search || siteFilter !== 'All' || dateFilter) && (
            <button
              type="button"
              onClick={() => {
                setSearch('');
                setSiteFilter('All');
                setDateFilter('');
              }}
              className="text-xs font-semibold text-[#C2410C] hover:underline whitespace-nowrap cursor-pointer"
            >
              Clear filters
            </button>
          )}
        </div>

        <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
          <div className="relative">
            <Search
              className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none"
              aria-hidden="true"
            />
            <label htmlFor="history-search" className="sr-only">
              Search notes and instructions
            </label>
            <input
              id="history-search"
              type="search"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Search notes, sites, instructions…"
              className="w-full min-h-[44px] rounded-lg border border-slate-300 pl-10 pr-3 text-sm text-slate-900 placeholder:text-slate-400"
            />
          </div>

          <div>
            <label htmlFor="history-site" className="sr-only">
              Filter history by site
            </label>
            <select
              id="history-site"
              value={siteFilter}
              onChange={(e) => setSiteFilter(e.target.value)}
              className="w-full min-h-[44px] rounded-lg border border-slate-300 bg-white px-3 text-sm text-slate-900"
            >
              <option value="All">All Sites &amp; Daily Summaries</option>
              {sites.map((s) => (
                <option key={s.id} value={s.id}>
                  {s.name} ({s.engineer_name})
                </option>
              ))}
            </select>
          </div>

          <div>
            <label htmlFor="history-date" className="sr-only">
              Filter history by date
            </label>
            <input
              id="history-date"
              type="date"
              value={dateFilter}
              onChange={(e) => setDateFilter(e.target.value)}
              className="w-full min-h-[44px] rounded-lg border border-slate-300 px-3 text-sm text-slate-900 tabular-nums"
            />
          </div>
        </div>
      </section>

      {groupedByDate.length === 0 ? (
        <div className="bg-white border border-slate-200 rounded-2xl p-8 text-center">
          <p className="text-sm font-semibold text-slate-800">No history entries yet.</p>
          <p className="mt-1 text-xs text-slate-500">
            Daily PM logs, site instructions, material transfers, and approved hold points will appear here automatically.
          </p>
        </div>
      ) : (
        <div className="space-y-6">
          {groupedByDate.map(([dateISO, items]) => (
            <section key={dateISO} className="space-y-3">
              <h3 className="text-sm font-bold text-slate-700 font-mono tabular-nums px-1">
                {formatDateShort(dateISO)}
              </h3>
              <div className="bg-white border border-slate-200 rounded-2xl divide-y divide-slate-100 overflow-hidden">
                {items.map((item) => {
                  const isConfirming = confirmDeleteId === item.id;
                  const isDeleting = deletingId === item.id;
                  return (
                    <article key={item.id} className="p-4 sm:p-5 space-y-1.5">
                      <div className="flex items-start justify-between gap-3">
                        <div className="flex items-start gap-2.5 min-w-0 flex-1">
                          {item.kind === 'hold-point' ? (
                            <CheckCircle2
                              className="w-4 h-4 text-emerald-700 shrink-0 mt-0.5"
                              aria-hidden="true"
                            />
                          ) : (
                            <FileText
                              className="w-4 h-4 text-[#C2410C] shrink-0 mt-0.5"
                              aria-hidden="true"
                            />
                          )}
                          <div className="min-w-0 flex-1">
                            <h4 className="text-sm font-bold text-slate-900">{item.title}</h4>
                            <p className="text-xs text-slate-500">{item.subtitle}</p>
                            {item.body && (
                              <p className="mt-2 text-sm text-slate-800 whitespace-pre-line leading-relaxed break-words">
                                {item.body}
                              </p>
                            )}
                            {item.extra && (
                              <p className="mt-1.5 text-xs text-slate-700 font-medium break-words">
                                {item.extra}
                              </p>
                            )}
                          </div>
                        </div>

                        {canDeleteEntry(item) && (
                          <div className="flex items-center gap-1.5 shrink-0">
                            {isConfirming ? (
                              <>
                                <button
                                  type="button"
                                  disabled={isDeleting}
                                  onClick={() => void handleConfirmDelete(item)}
                                  className="min-h-[34px] px-2.5 rounded-lg bg-red-700 text-white text-xs font-semibold hover:bg-red-800 disabled:opacity-60 inline-flex items-center gap-1 cursor-pointer"
                                >
                                  {isDeleting && (
                                    <Loader2 className="w-3 h-3 animate-spin" aria-hidden="true" />
                                  )}
                                  <span>Delete</span>
                                </button>
                                <button
                                  type="button"
                                  disabled={isDeleting}
                                  onClick={() => setConfirmDeleteId(null)}
                                  className="min-h-[34px] px-2.5 rounded-lg border border-slate-200 bg-white text-slate-600 text-xs font-semibold hover:bg-slate-50 cursor-pointer"
                                >
                                  Cancel
                                </button>
                              </>
                            ) : (
                              <button
                                type="button"
                                onClick={() => setConfirmDeleteId(item.id)}
                                aria-label={`Delete ${item.title} on ${formatDateShort(item.date)}`}
                                title="Delete entry"
                                className="min-w-[36px] min-h-[36px] flex items-center justify-center rounded-lg border border-slate-200 text-slate-500 hover:text-red-700 hover:bg-red-50 cursor-pointer"
                              >
                                <Trash2 className="w-4 h-4" aria-hidden="true" />
                              </button>
                            )}
                          </div>
                        )}
                      </div>
                    </article>
                  );
                })}
              </div>
            </section>
          ))}
        </div>
      )}
    </div>
  );
}
