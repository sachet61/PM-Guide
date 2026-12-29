import { CheckCircle2, X } from 'lucide-react';
import { useEffect } from 'react';
import {
  computeSiteCheckProgress,
  formatDateShort,
  getSiteCheckLabel,
  getSiteCheckRoutineItems,
  isSiteCheckItemCompleted,
} from '../lib/domain-utils';
import type { SiteToggleKey } from '../lib/jcg-standards';
import type { DailyRoutineCheck, SaveState, Site } from '../types/database';
import { SaveIndicator } from './SaveIndicator';

interface SiteCheckSheetModalProps {
  open: boolean;
  site: Site | null;
  checkKey: SiteToggleKey | null;
  logDate: string;
  routineChecks: DailyRoutineCheck[];
  saveState: SaveState;
  onToggleItem: (
    siteId: string,
    checkKey: SiteToggleKey,
    blockName: string,
    itemKey: string,
    completed: boolean
  ) => Promise<void>;
  onMarkComplete: (siteId: string, checkKey: SiteToggleKey) => Promise<void>;
  onClose: () => void;
}

export function SiteCheckSheetModal({
  open,
  site,
  checkKey,
  logDate,
  routineChecks,
  saveState,
  onToggleItem,
  onMarkComplete,
  onClose,
}: SiteCheckSheetModalProps) {
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open, onClose]);

  if (!open || !site || !checkKey) return null;

  const checkLabel = getSiteCheckLabel(checkKey);
  const items = getSiteCheckRoutineItems(checkKey);
  const progress = computeSiteCheckProgress(routineChecks, logDate, site.id, checkKey);
  const blockSubtitle = Array.from(new Set(items.map((i) => `${i.time} ${i.blockName}`))).join(' · ');

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="site-check-sheet-title"
      className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-slate-950/60 p-0 sm:p-4"
      onClick={onClose}
    >
      <div
        className="w-full max-w-lg bg-white rounded-t-3xl sm:rounded-2xl border border-slate-200 shadow-2xl overflow-hidden flex flex-col max-h-[88vh]"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Mobile Drag Handle Affordance */}
        <div className="sm:hidden pt-3 pb-1 flex justify-center shrink-0">
          <div className="w-10 h-1.5 rounded-full bg-slate-300" aria-hidden="true" />
        </div>

        {/* Sheet Header */}
        <div className="flex items-start justify-between gap-4 px-5 py-4 border-b border-slate-200 shrink-0">
          <div className="min-w-0">
            <p className="text-xs text-slate-600 tabular-nums">
              {site.name}
              <span className="mx-1.5 text-slate-400" aria-hidden="true">
                ·
              </span>
              {formatDateShort(logDate)}
              <span className="mx-1.5 text-slate-400" aria-hidden="true">
                ·
              </span>
              <span className="font-semibold text-slate-900">
                {progress.done}/{progress.total} checked
              </span>
            </p>
            <h2
              id="site-check-sheet-title"
              className="text-lg font-bold text-slate-900 mt-0.5 leading-tight"
            >
              {checkLabel} Checklist
            </h2>
            <p className="text-xs text-slate-500 mt-0.5 truncate">{blockSubtitle}</p>
          </div>

          <div className="flex items-center gap-1 shrink-0">
            <SaveIndicator state={saveState} />
            <button
              type="button"
              onClick={onClose}
              aria-label={`Close ${checkLabel} checklist`}
              className="min-w-[44px] min-h-[44px] -mr-2 flex items-center justify-center rounded-lg text-slate-600 hover:bg-slate-100 cursor-pointer"
            >
              <X className="w-5 h-5" aria-hidden="true" />
            </button>
          </div>
        </div>

        {/* Checklist Body */}
        <div className="flex-1 overflow-y-auto divide-y divide-slate-100">
          {items.map(({ blockName, item }) => {
            const checked = isSiteCheckItemCompleted(
              routineChecks,
              logDate,
              site.id,
              checkKey,
              item.key
            );
            return (
              <label
                key={item.key}
                className="flex items-start gap-3.5 px-5 py-4 min-h-[60px] cursor-pointer hover:bg-slate-50 transition-colors"
              >
                <input
                  type="checkbox"
                  checked={checked}
                  onChange={(e) =>
                    onToggleItem(site.id, checkKey, blockName, item.key, e.target.checked)
                  }
                  className="mt-0.5 w-5 h-5 rounded accent-[#EA580C] shrink-0 cursor-pointer"
                />
                <span className="min-w-0 flex-1">
                  <span
                    className={`block text-sm font-semibold leading-snug ${
                      checked ? 'line-through text-slate-400' : 'text-slate-900'
                    }`}
                  >
                    {item.title}
                  </span>
                  <span className="block mt-1 text-xs text-slate-600 leading-relaxed">
                    {item.helper}
                  </span>
                </span>
              </label>
            );
          })}
        </div>

        {/* Pinned Bottom Action */}
        <div className="px-5 pt-4 pb-[max(1.25rem,env(safe-area-inset-bottom))] border-t border-slate-200 bg-slate-50 shrink-0 space-y-2">
          <button
            type="button"
            disabled={!progress.allDone}
            onClick={async () => {
              await onMarkComplete(site.id, checkKey);
              onClose();
            }}
            className="w-full min-h-[48px] rounded-xl bg-emerald-700 text-white text-sm font-semibold hover:bg-emerald-800 disabled:bg-slate-300 disabled:text-slate-600 disabled:cursor-not-allowed transition-colors inline-flex items-center justify-center gap-2 cursor-pointer"
          >
            <CheckCircle2 className="w-4 h-4" aria-hidden="true" />
            <span>Mark {checkLabel} Complete</span>
          </button>
          {!progress.allDone && (
            <p className="text-center text-xs text-slate-500">
              Check all {progress.total} required items to enable completion.
            </p>
          )}
        </div>
      </div>
    </div>
  );
}
