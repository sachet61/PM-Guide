import { Loader2, Plus, Trash2 } from 'lucide-react';
import { useMemo, useState } from 'react';
import { formatDateShort } from '../lib/domain-utils';
import { BLOCKER_CATEGORIES } from '../lib/jcg-standards';
import type {
  Blocker,
  BlockerCategory,
  BlockerStatus,
  Site,
} from '../types/database';

interface BlockersTabProps {
  sites: Site[];
  blockers: Blocker[];
  onOpenNewBlocker: () => void;
  onUpdateStatus: (id: string, status: BlockerStatus) => Promise<void>;
  onDeleteBlocker: (id: string) => Promise<void>;
  onClearResolved?: () => Promise<void>;
}

export function BlockersTab({
  sites,
  blockers,
  onOpenNewBlocker,
  onUpdateStatus,
  onDeleteBlocker,
  onClearResolved,
}: BlockersTabProps) {
  const [siteFilter, setSiteFilter] = useState<string>('All');
  const [categoryFilter, setCategoryFilter] = useState<'All' | BlockerCategory>('All');
  const [statusFilter, setStatusFilter] = useState<'All' | BlockerStatus>('Open');
  const [confirmClearResolved, setConfirmClearResolved] = useState(false);
  const [clearingResolved, setClearingResolved] = useState(false);
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);
  const [deletingId, setDeletingId] = useState<string | null>(null);

  const siteMap = useMemo(() => new Map(sites.map((s) => [s.id, s])), [sites]);

  const filtered = useMemo(() => {
    return blockers.filter((b) => {
      if (siteFilter !== 'All' && b.site_id !== siteFilter) return false;
      if (categoryFilter !== 'All' && b.category !== categoryFilter) return false;
      if (statusFilter === 'Open') {
        if (b.status === 'Resolved') return false;
      } else if (statusFilter !== 'All' && b.status !== statusFilter) {
        return false;
      }
      return true;
    });
  }, [blockers, siteFilter, categoryFilter, statusFilter]);

  const openCount = blockers.filter((b) => b.status === 'Open').length;
  const inProgressCount = blockers.filter((b) => b.status === 'In Progress').length;
  const resolvedCount = blockers.filter((b) => b.status === 'Resolved').length;

  const handleClearResolvedClick = async () => {
    if (!onClearResolved || clearingResolved) return;
    setClearingResolved(true);
    try {
      await onClearResolved();
      setConfirmClearResolved(false);
    } finally {
      setClearingResolved(false);
    }
  };

  const handleDeleteClick = async (id: string) => {
    if (deletingId) return;
    setDeletingId(id);
    try {
      await onDeleteBlocker(id);
      setConfirmDeleteId(null);
    } finally {
      setDeletingId(null);
    }
  };

  return (
    <div className="space-y-5">
      {/* Header & Filters */}
      <section className="bg-white border border-slate-200 rounded-2xl p-4 sm:p-5 space-y-4">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div>
            <h2 className="text-lg font-bold text-slate-900">Persistent Blockers</h2>
            <p className="text-xs text-slate-600 tabular-nums">
              {openCount} Open · {inProgressCount} In Progress · {resolvedCount} Resolved — carries forward until closed
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2 shrink-0">
            {onClearResolved && resolvedCount > 0 && (
              confirmClearResolved ? (
                <div className="flex items-center gap-1.5">
                  <button
                    type="button"
                    disabled={clearingResolved}
                    onClick={() => void handleClearResolvedClick()}
                    className="min-h-[40px] px-3 rounded-lg bg-red-700 text-white text-xs font-semibold hover:bg-red-800 disabled:opacity-60 inline-flex items-center gap-1 cursor-pointer"
                  >
                    {clearingResolved && (
                      <Loader2 className="w-3.5 h-3.5 animate-spin" aria-hidden="true" />
                    )}
                    <span>Confirm Clear ({resolvedCount})</span>
                  </button>
                  <button
                    type="button"
                    disabled={clearingResolved}
                    onClick={() => setConfirmClearResolved(false)}
                    className="min-h-[40px] px-3 rounded-lg border border-slate-200 bg-white text-slate-700 text-xs font-semibold hover:bg-slate-50 cursor-pointer"
                  >
                    Cancel
                  </button>
                </div>
              ) : (
                <button
                  type="button"
                  onClick={() => setConfirmClearResolved(true)}
                  className="min-h-[44px] px-3.5 rounded-lg border border-slate-200 bg-white text-slate-700 text-xs font-semibold hover:bg-red-50 hover:text-red-700 hover:border-red-200 transition-colors inline-flex items-center gap-1.5 cursor-pointer"
                >
                  <Trash2 className="w-3.5 h-3.5" aria-hidden="true" />
                  <span>Clear Resolved ({resolvedCount})</span>
                </button>
              )
            )}
            <button
              type="button"
              onClick={onOpenNewBlocker}
              className="min-h-[44px] px-4 rounded-lg bg-[#EA580C] text-white text-sm font-semibold hover:bg-[#C2410C] transition-colors inline-flex items-center justify-center gap-1.5 whitespace-nowrap shrink-0 cursor-pointer"
            >
              <Plus className="w-4 h-4" aria-hidden="true" />
              <span>New Blocker</span>
            </button>
          </div>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
          <div>
            <label htmlFor="blk-filter-status" className="block text-xs font-medium text-slate-600 mb-1">
              Status
            </label>
            <select
              id="blk-filter-status"
              value={statusFilter}
              onChange={(e) => setStatusFilter(e.target.value as 'All' | BlockerStatus)}
              className="w-full min-h-[44px] rounded-lg border border-slate-300 bg-white px-3 text-sm text-slate-900"
            >
              <option value="Open">Active (Open &amp; In Progress)</option>
              <option value="In Progress">In Progress Only</option>
              <option value="Resolved">Resolved</option>
              <option value="All">All Statuses</option>
            </select>
          </div>

          <div>
            <label htmlFor="blk-filter-site" className="block text-xs font-medium text-slate-600 mb-1">
              Site
            </label>
            <select
              id="blk-filter-site"
              value={siteFilter}
              onChange={(e) => setSiteFilter(e.target.value)}
              className="w-full min-h-[44px] rounded-lg border border-slate-300 bg-white px-3 text-sm text-slate-900"
            >
              <option value="All">All 15 Sites</option>
              {sites.map((s) => (
                <option key={s.id} value={s.id}>
                  {s.name}
                </option>
              ))}
            </select>
          </div>

          <div>
            <label htmlFor="blk-filter-cat" className="block text-xs font-medium text-slate-600 mb-1">
              Category
            </label>
            <select
              id="blk-filter-cat"
              value={categoryFilter}
              onChange={(e) =>
                setCategoryFilter(e.target.value as 'All' | BlockerCategory)
              }
              className="w-full min-h-[44px] rounded-lg border border-slate-300 bg-white px-3 text-sm text-slate-900"
            >
              <option value="All">All Categories</option>
              {BLOCKER_CATEGORIES.map((c) => (
                <option key={c} value={c}>
                  {c}
                </option>
              ))}
            </select>
          </div>
        </div>
      </section>

      {/* Blocker List */}
      {filtered.length === 0 ? (
        <div className="bg-white border border-slate-200 rounded-2xl p-8 text-center">
          <p className="text-sm font-semibold text-slate-800">No blockers match this filter.</p>
          <p className="mt-1 text-xs text-slate-500">
            Log unresolved drawing, material, machine, safety, client, or neighbor issues so they stay visible until resolved.
          </p>
        </div>
      ) : (
        <div className="space-y-3">
          {filtered.map((blk) => {
            const site = siteMap.get(blk.site_id);
            const loggedDate = blk.created_at ? blk.created_at.slice(0, 10) : '';
            const isConfirming = confirmDeleteId === blk.id;
            const isDeleting = deletingId === blk.id;
            return (
              <article
                key={blk.id}
                className="bg-white border border-slate-200 rounded-2xl p-4 sm:p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-4"
              >
                <div className="min-w-0 space-y-1">
                  <p className="text-xs text-slate-600 tabular-nums">
                    <span className="font-semibold text-slate-900">
                      {site?.name ?? 'Unknown Site'}
                    </span>
                    <span className="mx-1.5 text-slate-400" aria-hidden="true">
                      ·
                    </span>
                    <span>{blk.category}</span>
                    {blk.assigned_to && (
                      <>
                        <span className="mx-1.5 text-slate-400" aria-hidden="true">
                          ·
                        </span>
                        <span>Owner: {blk.assigned_to}</span>
                      </>
                    )}
                    {blk.due_date && (
                      <>
                        <span className="mx-1.5 text-slate-400" aria-hidden="true">
                          ·
                        </span>
                        <span>Due {formatDateShort(blk.due_date)}</span>
                      </>
                    )}
                  </p>
                  <h3
                    className={`text-base font-semibold leading-snug ${
                      blk.status === 'Resolved'
                        ? 'text-slate-500 line-through'
                        : 'text-slate-900'
                    }`}
                  >
                    {blk.title}
                  </h3>
                  <p className="text-xs font-medium text-slate-500 tabular-nums">
                    Status:{' '}
                    <span
                      className={
                        blk.status === 'Resolved'
                          ? 'text-emerald-700'
                          : blk.status === 'In Progress'
                            ? 'text-amber-800'
                            : 'text-red-700'
                      }
                    >
                      {blk.status}
                    </span>
                    {loggedDate && (
                      <span className="ml-2">
                        · Logged {formatDateShort(loggedDate)}
                      </span>
                    )}
                    {blk.resolved_at && (
                      <span className="ml-2">
                        · Closed {formatDateShort(blk.resolved_at.slice(0, 10))}
                      </span>
                    )}
                  </p>
                </div>

                <div className="flex flex-wrap items-center gap-2 shrink-0">
                  {blk.status !== 'In Progress' && blk.status !== 'Resolved' && (
                    <button
                      type="button"
                      onClick={() => onUpdateStatus(blk.id, 'In Progress')}
                      className="min-h-[40px] px-3.5 rounded-lg border border-amber-300 bg-amber-50 text-amber-900 text-xs font-semibold hover:bg-amber-100 cursor-pointer"
                    >
                      In Progress
                    </button>
                  )}
                  {blk.status !== 'Resolved' ? (
                    <button
                      type="button"
                      onClick={() => onUpdateStatus(blk.id, 'Resolved')}
                      className="min-h-[40px] px-3.5 rounded-lg bg-emerald-700 text-white text-xs font-semibold hover:bg-emerald-800 cursor-pointer"
                    >
                      Resolve
                    </button>
                  ) : (
                    <button
                      type="button"
                      onClick={() => onUpdateStatus(blk.id, 'Open')}
                      className="min-h-[40px] px-3.5 rounded-lg border border-slate-300 bg-white text-slate-700 text-xs font-semibold hover:bg-slate-50 cursor-pointer"
                    >
                      Reopen
                    </button>
                  )}
                  {isConfirming ? (
                    <div className="flex items-center gap-1.5">
                      <button
                        type="button"
                        disabled={isDeleting}
                        onClick={() => void handleDeleteClick(blk.id)}
                        className="min-h-[40px] px-3 rounded-lg bg-red-700 text-white text-xs font-semibold hover:bg-red-800 disabled:opacity-60 inline-flex items-center gap-1 cursor-pointer"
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
                        className="min-h-[40px] px-2.5 rounded-lg border border-slate-200 bg-white text-slate-600 text-xs font-semibold hover:bg-slate-50 cursor-pointer"
                      >
                        Cancel
                      </button>
                    </div>
                  ) : (
                    <button
                      type="button"
                      onClick={() => setConfirmDeleteId(blk.id)}
                      aria-label={`Delete blocker ${blk.title}`}
                      className="min-w-[40px] min-h-[40px] flex items-center justify-center rounded-lg border border-slate-200 text-slate-500 hover:text-red-700 hover:bg-red-50 cursor-pointer"
                    >
                      <Trash2 className="w-4 h-4" aria-hidden="true" />
                    </button>
                  )}
                </div>
              </article>
            );
          })}
        </div>
      )}
    </div>
  );
}
