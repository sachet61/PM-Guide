import {
  AlertTriangle,
  Check,
  ChevronDown,
  ChevronUp,
  Clock,
  Copy,
  X,
} from 'lucide-react';
import { useEffect, useMemo, useRef, useState } from 'react';
import {
  computeCuringStatus,
  countCompletedRoutine,
  formatDateShort,
  formatWhatsAppReport,
} from '../lib/domain-utils';
import { ROUTINE_BLOCKS, TOTAL_ROUTINE_ITEMS } from '../lib/jcg-standards';
import type { ErpCompactDigest } from '../lib/jadan-erp';
import type {
  Blocker,
  DailyRoutineCheck,
  PmDailySummary,
  PmSiteLog,
  SaveState,
  Site,
  SiteCuringTimer,
} from '../types/database';
import { SaveIndicator } from './SaveIndicator';

interface RoutineTabProps {
  logDate: string;
  onDateChange: (dateISO: string) => void;
  sites: Site[];
  routineChecks: DailyRoutineCheck[];
  dailySummary: PmDailySummary | undefined;
  siteLogs: PmSiteLog[];
  blockers: Blocker[];
  curingTimers: SiteCuringTimer[];
  erpDigest?: ErpCompactDigest | null;
  onToggleRoutine: (blockName: string, itemKey: string, completed: boolean) => Promise<void>;
  onSaveSummary: (
    logDate: string,
    payload: {
      general_log: string;
      ceo_simon_sync_notes: string;
      tomorrow_priorities: string;
    }
  ) => Promise<void>;
  onOpenBlockers: () => void;
  onOpenErp?: () => void;
  onOpenSiteTimers: (siteId: string) => void;
}

export function RoutineTab({
  logDate,
  onDateChange,
  sites,
  routineChecks,
  dailySummary,
  siteLogs,
  blockers,
  curingTimers,
  erpDigest,
  onToggleRoutine,
  onSaveSummary,
  onOpenBlockers,
  onOpenErp,
  onOpenSiteTimers,
}: RoutineTabProps) {
  const [openBlocks, setOpenBlocks] = useState<Record<string, boolean>>({
    morning: true,
    midday: true,
    afternoon: false,
    evening: false,
  });

  const [generalLog, setGeneralLog] = useState(dailySummary?.general_log ?? '');
  const [ceoNotes, setCeoNotes] = useState(dailySummary?.ceo_simon_sync_notes ?? '');
  const [priorities, setPriorities] = useState(dailySummary?.tomorrow_priorities ?? '');
  const [saveState, setSaveState] = useState<SaveState>('idle');
  const [checklistSaveState, setChecklistSaveState] = useState<SaveState>('idle');
  const [copiedNotice, setCopiedNotice] = useState(false);
  const [reportPreview, setReportPreview] = useState<string | null>(null);

  const debounceRef = useRef<number | null>(null);
  const lastDateRef = useRef(logDate);

  // Reset local text buffers only when switching dates (not during typing)
  useEffect(() => {
    if (lastDateRef.current !== logDate) {
      lastDateRef.current = logDate;
      setGeneralLog(dailySummary?.general_log ?? '');
      setCeoNotes(dailySummary?.ceo_simon_sync_notes ?? '');
      setPriorities(dailySummary?.tomorrow_priorities ?? '');
      setSaveState('idle');
    }
  }, [logDate, dailySummary]);

  // Also hydrate on initial load if summary arrives asynchronously
  useEffect(() => {
    if (
      saveState === 'idle' &&
      !generalLog &&
      !ceoNotes &&
      !priorities &&
      dailySummary &&
      (dailySummary.general_log ||
        dailySummary.ceo_simon_sync_notes ||
        dailySummary.tomorrow_priorities)
    ) {
      setGeneralLog(dailySummary.general_log);
      setCeoNotes(dailySummary.ceo_simon_sync_notes);
      setPriorities(dailySummary.tomorrow_priorities);
    }
  }, [dailySummary, saveState, generalLog, ceoNotes, priorities]);

  useEffect(() => {
    return () => {
      if (debounceRef.current) window.clearTimeout(debounceRef.current);
    };
  }, []);

  const scheduleSummarySave = (next: {
    general_log: string;
    ceo_simon_sync_notes: string;
    tomorrow_priorities: string;
  }) => {
    setSaveState('saving');
    if (debounceRef.current) window.clearTimeout(debounceRef.current);
    const targetDate = logDate;
    debounceRef.current = window.setTimeout(async () => {
      try {
        await onSaveSummary(targetDate, next);
        setSaveState('saved');
      } catch {
        setSaveState('error');
      }
    }, 500);
  };

  const completedMap = useMemo(() => {
    const map = new Map<string, boolean>();
    for (const c of routineChecks) {
      if (c.log_date === logDate) {
        map.set(c.item_key, c.completed);
      }
    }
    return map;
  }, [routineChecks, logDate]);

  const doneCount = countCompletedRoutine(routineChecks, logDate);
  const progressPct = Math.round((doneCount / TOTAL_ROUTINE_ITEMS) * 100);

  const openBlockers = useMemo(
    () =>
      blockers.filter(
        (b) => !b.archived_at && (b.status === 'Open' || b.status === 'In Progress')
      ),
    [blockers]
  );

  const overdueBlockers = useMemo(
    () => openBlockers.filter((b) => Boolean(b.due_date && b.due_date < logDate)),
    [openBlockers, logDate]
  );

  const missingDsrCount = erpDigest?.metrics?.missingReportsCount ?? 0;

  const siteMap = useMemo(() => new Map(sites.map((s) => [s.id, s])), [sites]);

  const activeAlerts = useMemo(() => {
    return curingTimers
      .filter((t) => !t.completed)
      .map((timer) => ({
        timer,
        site: siteMap.get(timer.site_id),
        status: computeCuringStatus(timer, logDate),
      }))
      .filter((entry) => entry.status.alertLabel !== null);
  }, [curingTimers, siteMap, logDate]);

  const handleToggle = async (blockName: string, itemKey: string, nextVal: boolean) => {
    setChecklistSaveState('saving');
    try {
      await onToggleRoutine(blockName, itemKey, nextVal);
      setChecklistSaveState('saved');
    } catch {
      setChecklistSaveState('error');
    }
  };

  const handleCopyReport = async () => {
    const report = formatWhatsAppReport({
      logDate,
      routineChecks,
      summary: {
        id: dailySummary?.id ?? 'draft',
        log_date: logDate,
        general_log: generalLog,
        ceo_simon_sync_notes: ceoNotes,
        tomorrow_priorities: priorities,
        updated_at: new Date().toISOString(),
      },
      sites,
      siteLogs,
      openBlockerCount: openBlockers.length,
    });

    try {
      if (navigator.clipboard && navigator.clipboard.writeText) {
        await navigator.clipboard.writeText(report);
        setCopiedNotice(true);
        window.setTimeout(() => setCopiedNotice(false), 2500);
      } else {
        setReportPreview(report);
      }
    } catch {
      setReportPreview(report);
    }
  };

  return (
    <div className="space-y-6">
      {/* Top Bar: Date picker + Routine Progress */}
      <section className="bg-white border border-slate-200 rounded-2xl p-4 sm:p-5">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
          <div className="flex items-center gap-3">
            <div>
              <label
                htmlFor="routine-log-date"
                className="block text-xs font-medium text-slate-600 mb-1"
              >
                Active Log Date
              </label>
              <input
                id="routine-log-date"
                type="date"
                value={logDate}
                onChange={(e) => {
                  if (e.target.value) onDateChange(e.target.value);
                }}
                className="min-h-[40px] px-3 rounded-lg border border-slate-300 bg-slate-50 text-sm font-semibold text-slate-900 tabular-nums focus:outline-none focus:ring-2 focus:ring-[#EA580C]/30 focus:border-[#EA580C] cursor-pointer"
              />
            </div>
          </div>

          <div className="sm:text-right flex items-center justify-between sm:block gap-3">
            <div className="flex items-center gap-2 sm:justify-end">
              <SaveIndicator state={checklistSaveState} />
              <span className="text-lg font-bold text-slate-900 tabular-nums">
                {doneCount} / {TOTAL_ROUTINE_ITEMS} Done
              </span>
            </div>
            <p className="text-xs text-slate-600 tabular-nums">
              {progressPct}% complete · {formatDateShort(logDate)}
            </p>
          </div>
        </div>

        <div
          className="mt-4 h-2.5 w-full bg-slate-100 rounded-full overflow-hidden"
          role="progressbar"
          aria-valuenow={doneCount}
          aria-valuemin={0}
          aria-valuemax={TOTAL_ROUTINE_ITEMS}
          aria-label="Daily routine progress"
        >
          <div
            className="h-full bg-[#EA580C] transition-all duration-200 rounded-full"
            style={{ width: `${progressPct}%` }}
          />
        </div>
      </section>

      {/* Active Alerts Strip */}
      <section
        aria-label="Active alerts"
        className="bg-white border border-slate-200 rounded-2xl p-4 sm:p-5"
      >
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1">
            <AlertTriangle className="w-4 h-4 text-[#C2410C] shrink-0" aria-hidden="true" />
            <h2 className="text-sm font-bold text-slate-900">Active Alerts</h2>
            <span className="text-xs text-slate-500" aria-hidden="true">
              ·
            </span>
            <button
              type="button"
              onClick={onOpenBlockers}
              className="text-sm font-semibold text-[#C2410C] hover:underline tabular-nums cursor-pointer"
            >
              {openBlockers.length} Open {openBlockers.length === 1 ? 'Blocker' : 'Blockers'}
            </button>
            {overdueBlockers.length > 0 && (
              <>
                <span className="text-xs text-slate-500" aria-hidden="true">
                  ·
                </span>
                <button
                  type="button"
                  onClick={onOpenBlockers}
                  className="text-sm font-semibold text-red-700 hover:underline tabular-nums cursor-pointer"
                >
                  {overdueBlockers.length} Overdue
                </button>
              </>
            )}
            {onOpenErp && missingDsrCount > 0 && (
              <>
                <span className="text-xs text-slate-500" aria-hidden="true">
                  ·
                </span>
                <button
                  type="button"
                  onClick={onOpenErp}
                  className="text-sm font-semibold text-slate-800 hover:text-[#C2410C] hover:underline tabular-nums cursor-pointer"
                >
                  {missingDsrCount} Missing ERP {missingDsrCount === 1 ? 'DSR' : 'DSRs'}
                </button>
              </>
            )}
          </div>
          <span className="text-xs text-slate-600 tabular-nums">
            {activeAlerts.length} curing {activeAlerts.length === 1 ? 'reminder' : 'reminders'} due
          </span>
        </div>

        {(activeAlerts.length > 0 || overdueBlockers.length > 0) ? (
          <ul className="mt-3 divide-y divide-slate-100 border-t border-slate-100">
            {overdueBlockers.slice(0, 3).map((blk) => (
              <li key={blk.id} className="py-2.5 flex items-center justify-between gap-3">
                <div className="min-w-0 flex items-start gap-2.5 text-sm">
                  <AlertTriangle className="w-4 h-4 text-red-700 shrink-0 mt-0.5" aria-hidden="true" />
                  <p className="text-slate-800">
                    <span className="font-semibold">{siteMap.get(blk.site_id)?.name ?? 'Site'}</span> —{' '}
                    {blk.title}{' '}
                    <span className="text-xs font-semibold text-red-700 tabular-nums">
                      (overdue since {formatDateShort(blk.due_date!)})
                    </span>
                  </p>
                </div>
                <button
                  type="button"
                  onClick={onOpenBlockers}
                  className="text-xs font-semibold text-slate-900 hover:text-[#C2410C] whitespace-nowrap shrink-0 min-h-[36px] px-2 cursor-pointer"
                >
                  View →
                </button>
              </li>
            ))}
            {activeAlerts.map(({ timer, site, status }) => (
              <li key={timer.id} className="py-2.5 flex items-center justify-between gap-3">
                <div className="min-w-0 flex items-start gap-2.5 text-sm">
                  <Clock className="w-4 h-4 text-amber-700 shrink-0 mt-0.5" aria-hidden="true" />
                  <p className="text-slate-800">
                    <span className="font-semibold">{site?.name ?? 'Site'}</span> —{' '}
                    {timer.element_label} {status.alertLabel}
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => onOpenSiteTimers(timer.site_id)}
                  className="text-xs font-semibold text-slate-900 hover:text-[#C2410C] whitespace-nowrap shrink-0 min-h-[36px] px-2 cursor-pointer"
                >
                  Open →
                </button>
              </li>
            ))}
          </ul>
        ) : (
          <p className="mt-2 text-xs text-slate-500">
            No curing reminders or overdue blockers due today. Add cast dates in SOP &amp; Timers to get automatic alerts here.
          </p>
        )}
      </section>

      {/* Main Responsive Split: Checklists & General Daily PM Log */}
      <div className="grid grid-cols-1 xl:grid-cols-12 gap-6 items-start">
        {/* 4 Collapsible Time-Blocked Daily Checklists */}
        <div className="xl:col-span-7 space-y-4">
          {ROUTINE_BLOCKS.map((block) => {
            const isOpen = openBlocks[block.id] ?? false;
            const blockDone = block.items.filter((i) => completedMap.get(i.key)).length;
            return (
              <section
                key={block.id}
                className="bg-white border border-slate-200 rounded-2xl overflow-hidden"
              >
                <button
                  type="button"
                  onClick={() =>
                    setOpenBlocks((prev) => ({ ...prev, [block.id]: !isOpen }))
                  }
                  aria-expanded={isOpen}
                  className="w-full min-h-[58px] px-4 sm:px-5 py-3 flex items-center justify-between gap-3 text-left hover:bg-slate-50 transition-colors cursor-pointer"
                >
                  <div className="min-w-0">
                    <div className="flex items-center gap-2 text-xs font-mono tabular-nums text-[#C2410C] font-medium">
                      <span>{block.time}</span>
                      <span aria-hidden="true" className="text-slate-400">
                        ·
                      </span>
                      <span className="text-slate-600">
                        {blockDone}/{block.items.length} done
                      </span>
                    </div>
                    <h2 className="text-base font-bold text-slate-900 mt-0.5 truncate">
                      {block.blockName}
                    </h2>
                  </div>
                  {isOpen ? (
                    <ChevronUp className="w-5 h-5 text-slate-500 shrink-0" aria-hidden="true" />
                  ) : (
                    <ChevronDown className="w-5 h-5 text-slate-500 shrink-0" aria-hidden="true" />
                  )}
                </button>

                {isOpen && (
                  <ul className="divide-y divide-slate-100 border-t border-slate-200">
                    {block.items.map((item) => {
                      const checked = completedMap.get(item.key) ?? false;
                      return (
                        <li key={item.key}>
                          <label className="flex items-start gap-3.5 px-4 sm:px-5 py-3.5 min-h-[56px] cursor-pointer hover:bg-slate-50/70 transition-colors">
                            <input
                              type="checkbox"
                              checked={checked}
                              onChange={(e) =>
                                handleToggle(block.blockName, item.key, e.target.checked)
                              }
                              className="mt-0.5 w-5 h-5 rounded border-slate-400 text-[#EA580C] accent-[#EA580C] shrink-0 cursor-pointer"
                            />
                            <span className="min-w-0 flex-1">
                              <span
                                className={`block text-sm font-semibold leading-snug ${
                                  checked
                                    ? 'line-through text-slate-400'
                                    : 'text-slate-900'
                                }`}
                              >
                                {item.title}
                              </span>
                              <span className="block mt-1 text-xs text-slate-600 leading-relaxed">
                                {item.helper}
                              </span>
                            </span>
                          </label>
                        </li>
                      );
                    })}
                  </ul>
                )}
              </section>
            );
          })}
        </div>

        {/* Today's General PM Log Card */}
        <section className="xl:col-span-5 bg-white border border-slate-200 rounded-2xl p-4 sm:p-5 space-y-5 xl:sticky xl:top-20">
          <div className="flex items-center justify-between gap-3">
            <div>
              <h2 className="text-lg font-bold text-slate-900">Today&apos;s General PM Log</h2>
              <p className="text-xs text-slate-600">
                Auto-saves as you type · {formatDateShort(logDate)}
              </p>
            </div>
            <SaveIndicator state={saveState} />
          </div>

          <div className="space-y-4">
            <div>
              <label
                htmlFor="general-daily-log"
                className="block text-sm font-semibold text-slate-800 mb-1.5"
              >
                General Daily PM Log
              </label>
              <textarea
                id="general-daily-log"
                rows={4}
                value={generalLog}
                onChange={(e) => {
                  const v = e.target.value;
                  setGeneralLog(v);
                  scheduleSummarySave({
                    general_log: v,
                    ceo_simon_sync_notes: ceoNotes,
                    tomorrow_priorities: priorities,
                  });
                }}
                placeholder="Overall field progress, site visits, key decisions made today…"
                className="w-full rounded-lg border border-slate-300 px-3.5 py-2.5 text-sm text-slate-900 placeholder:text-slate-400 leading-relaxed focus:outline-none focus:ring-2 focus:ring-[#EA580C]/30 focus:border-[#EA580C]"
              />
            </div>

            <div>
              <label
                htmlFor="ceo-sync-notes"
                className="block text-sm font-semibold text-slate-800 mb-1.5"
              >
                CEO / Simon Sync Notes
              </label>
              <textarea
                id="ceo-sync-notes"
                rows={3}
                value={ceoNotes}
                onChange={(e) => {
                  const v = e.target.value;
                  setCeoNotes(v);
                  scheduleSummarySave({
                    general_log: generalLog,
                    ceo_simon_sync_notes: v,
                    tomorrow_priorities: priorities,
                  });
                }}
                placeholder="Escalations, approvals requested, budget or timeline sync…"
                className="w-full rounded-lg border border-slate-300 px-3.5 py-2.5 text-sm text-slate-900 placeholder:text-slate-400 leading-relaxed focus:outline-none focus:ring-2 focus:ring-[#EA580C]/30 focus:border-[#EA580C]"
              />
            </div>

            <div>
              <label
                htmlFor="tomorrow-priorities"
                className="block text-sm font-semibold text-slate-800 mb-1.5"
              >
                Tomorrow&apos;s Top Priorities
              </label>
              <textarea
                id="tomorrow-priorities"
                rows={3}
                value={priorities}
                onChange={(e) => {
                  const v = e.target.value;
                  setPriorities(v);
                  scheduleSummarySave({
                    general_log: generalLog,
                    ceo_simon_sync_notes: ceoNotes,
                    tomorrow_priorities: v,
                  });
                }}
                placeholder="1. Morning dhalan checks · 2. Client sign-offs · 3. Urgent orders…"
                className="w-full rounded-lg border border-slate-300 px-3.5 py-2.5 text-sm text-slate-900 placeholder:text-slate-400 leading-relaxed focus:outline-none focus:ring-2 focus:ring-[#EA580C]/30 focus:border-[#EA580C]"
              />
            </div>
          </div>

          <div className="pt-1 flex flex-col gap-2">
            <button
              type="button"
              onClick={handleCopyReport}
              className="w-full min-h-[48px] rounded-lg bg-[#0F172A] text-white text-sm font-semibold hover:bg-slate-800 transition-colors flex items-center justify-center gap-2 cursor-pointer"
            >
              {copiedNotice ? (
                <>
                  <Check className="w-4 h-4 text-emerald-400" aria-hidden="true" />
                  <span>Copied Report for WhatsApp</span>
                </>
              ) : (
                <>
                  <Copy className="w-4 h-4" aria-hidden="true" />
                  <span>Copy Daily Report for WhatsApp</span>
                </>
              )}
            </button>
            <button
              type="button"
              onClick={() =>
                setReportPreview(
                  formatWhatsAppReport({
                    logDate,
                    routineChecks,
                    summary: {
                      id: dailySummary?.id ?? 'draft',
                      log_date: logDate,
                      general_log: generalLog,
                      ceo_simon_sync_notes: ceoNotes,
                      tomorrow_priorities: priorities,
                      updated_at: new Date().toISOString(),
                    },
                    sites,
                    siteLogs,
                    openBlockerCount: openBlockers.length,
                  })
                )
              }
              className="w-full min-h-[40px] rounded-lg text-xs font-medium text-slate-600 hover:text-slate-900 hover:bg-slate-100 transition-colors cursor-pointer"
            >
              Preview formatted WhatsApp text
            </button>
          </div>
        </section>
      </div>

      {/* WhatsApp Preview Modal */}
      {reportPreview !== null && (
        <div
          role="dialog"
          aria-modal="true"
          aria-labelledby="wa-preview-title"
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/60 p-4"
          onClick={() => setReportPreview(null)}
        >
          <div
            className="w-full max-w-lg bg-white rounded-2xl border border-slate-200 shadow-2xl overflow-hidden flex flex-col max-h-[85vh]"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between px-5 py-4 border-b border-slate-200">
              <h2 id="wa-preview-title" className="text-lg font-bold text-slate-900">
                WhatsApp Daily Report
              </h2>
              <button
                type="button"
                onClick={() => setReportPreview(null)}
                aria-label="Close report preview"
                className="min-w-[40px] min-h-[40px] flex items-center justify-center rounded-lg text-slate-600 hover:bg-slate-100 cursor-pointer"
              >
                <X className="w-5 h-5" aria-hidden="true" />
              </button>
            </div>
            <div className="p-5 overflow-y-auto flex-1">
              <pre className="whitespace-pre-wrap font-mono text-xs text-slate-800 bg-slate-50 border border-slate-200 rounded-xl p-4 leading-relaxed">
                {reportPreview}
              </pre>
            </div>
            <div className="px-5 py-3 border-t border-slate-200 flex items-center gap-3">
              <button
                type="button"
                onClick={() => setReportPreview(null)}
                className="flex-1 min-h-[44px] rounded-lg border border-slate-300 text-sm font-medium text-slate-700 hover:bg-slate-50 cursor-pointer"
              >
                Close
              </button>
              <button
                type="button"
                onClick={async () => {
                  try {
                    await navigator.clipboard.writeText(reportPreview);
                    setCopiedNotice(true);
                    window.setTimeout(() => setCopiedNotice(false), 2500);
                  } catch {
                    // User can still copy manually from the preview box
                  }
                }}
                className="flex-1 min-h-[44px] rounded-lg bg-[#EA580C] text-white text-sm font-semibold hover:bg-[#C2410C] cursor-pointer"
              >
                Copy Text
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
