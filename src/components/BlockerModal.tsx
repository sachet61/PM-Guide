import { X } from 'lucide-react';
import { useEffect, useState, type FormEvent } from 'react';
import { BLOCKER_CATEGORIES } from '../lib/jcg-standards';
import type { BlockerCategory, Site } from '../types/database';

interface BlockerModalProps {
  open: boolean;
  sites: Site[];
  defaultSiteId?: string;
  onClose: () => void;
  onSubmit: (payload: {
    site_id: string;
    category: BlockerCategory;
    title: string;
    assigned_to: string;
    due_date: string | null;
  }) => Promise<void>;
}

export function BlockerModal({
  open,
  sites,
  defaultSiteId,
  onClose,
  onSubmit,
}: BlockerModalProps) {
  const [siteId, setSiteId] = useState(defaultSiteId || sites[0]?.id || '');
  const [category, setCategory] = useState<BlockerCategory>('Material');
  const [title, setTitle] = useState('');
  const [assignedTo, setAssignedTo] = useState('');
  const [dueDate, setDueDate] = useState('');
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!open) return;
    const nextSiteId = defaultSiteId || sites[0]?.id || '';
    setSiteId(nextSiteId);
    const matched = sites.find((s) => s.id === nextSiteId);
    setAssignedTo(matched?.engineer_name ?? '');
    setTitle('');
    setCategory('Material');
    setDueDate('');
    setError(null);
  }, [open, defaultSiteId, sites]);

  if (!open) return null;

  const handleSiteChange = (id: string) => {
    setSiteId(id);
    const matched = sites.find((s) => s.id === id);
    if (matched) setAssignedTo(matched.engineer_name);
  };

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    if (!siteId) {
      setError('Select a site.');
      return;
    }
    if (!title.trim()) {
      setError('Describe the blocker before saving.');
      return;
    }
    setSaving(true);
    setError(null);
    try {
      await onSubmit({
        site_id: siteId,
        category,
        title: title.trim(),
        assigned_to: assignedTo.trim(),
        due_date: dueDate || null,
      });
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to save blocker.');
    } finally {
      setSaving(false);
    }
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="new-blocker-title"
      className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-slate-950/60 p-0 sm:p-4"
      onClick={onClose}
    >
      <div
        className="w-full max-w-lg bg-white rounded-t-2xl sm:rounded-2xl border border-slate-200 shadow-2xl overflow-hidden"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center justify-between px-5 py-4 border-b border-slate-200">
          <h2 id="new-blocker-title" className="text-lg font-bold text-slate-900">
            New Blocker
          </h2>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close new blocker form"
            className="min-w-[44px] min-h-[44px] -mr-2 flex items-center justify-center rounded-lg text-slate-600 hover:bg-slate-100 cursor-pointer"
          >
            <X className="w-5 h-5" aria-hidden="true" />
          </button>
        </div>

        <form onSubmit={handleSubmit} className="p-5 space-y-4 pb-safe">
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div>
              <label htmlFor="blk-site" className="block text-sm font-medium text-slate-700 mb-1.5">
                Site
              </label>
              <select
                id="blk-site"
                value={siteId}
                onChange={(e) => handleSiteChange(e.target.value)}
                className="w-full min-h-[44px] rounded-lg border border-slate-300 bg-white px-3 text-sm text-slate-900 focus:outline-none focus:ring-2 focus:ring-[#EA580C]/30 focus:border-[#EA580C]"
              >
                {sites.map((s) => (
                  <option key={s.id} value={s.id}>
                    {s.name} ({s.engineer_name})
                  </option>
                ))}
              </select>
            </div>

            <div>
              <label htmlFor="blk-category" className="block text-sm font-medium text-slate-700 mb-1.5">
                Category
              </label>
              <select
                id="blk-category"
                value={category}
                onChange={(e) => setCategory(e.target.value as BlockerCategory)}
                className="w-full min-h-[44px] rounded-lg border border-slate-300 bg-white px-3 text-sm text-slate-900 focus:outline-none focus:ring-2 focus:ring-[#EA580C]/30 focus:border-[#EA580C]"
              >
                {BLOCKER_CATEGORIES.map((c) => (
                  <option key={c} value={c}>
                    {c}
                  </option>
                ))}
              </select>
            </div>
          </div>

          <div>
            <label htmlFor="blk-title" className="block text-sm font-medium text-slate-700 mb-1.5">
              Blocker Description
            </label>
            <input
              id="blk-title"
              type="text"
              value={title}
              onChange={(e) => setTitle(e.target.value)}
              placeholder="e.g., Waiting on revised 2nd floor beam drawing"
              className="w-full min-h-[44px] rounded-lg border border-slate-300 px-3.5 text-sm text-slate-900 placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-[#EA580C]/30 focus:border-[#EA580C]"
            />
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div>
              <label htmlFor="blk-assigned" className="block text-sm font-medium text-slate-700 mb-1.5">
                Assigned To
              </label>
              <input
                id="blk-assigned"
                type="text"
                value={assignedTo}
                onChange={(e) => setAssignedTo(e.target.value)}
                placeholder="Engineer / Vendor / Consultant"
                className="w-full min-h-[44px] rounded-lg border border-slate-300 px-3.5 text-sm text-slate-900 placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-[#EA580C]/30 focus:border-[#EA580C]"
              />
            </div>

            <div>
              <label htmlFor="blk-due" className="block text-sm font-medium text-slate-700 mb-1.5">
                Target Due Date
              </label>
              <input
                id="blk-due"
                type="date"
                value={dueDate}
                onChange={(e) => setDueDate(e.target.value)}
                className="w-full min-h-[44px] rounded-lg border border-slate-300 px-3 text-sm text-slate-900 tabular-nums focus:outline-none focus:ring-2 focus:ring-[#EA580C]/30 focus:border-[#EA580C]"
              />
            </div>
          </div>

          {error && (
            <p role="alert" className="text-sm text-red-700 bg-red-50 border border-red-200 rounded-lg px-3 py-2">
              {error}
            </p>
          )}

          <div className="flex items-center gap-3 pt-2">
            <button
              type="button"
              onClick={onClose}
              className="flex-1 min-h-[44px] rounded-lg border border-slate-300 bg-white text-slate-700 text-sm font-medium hover:bg-slate-50 cursor-pointer"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={saving}
              className="flex-1 min-h-[44px] rounded-lg bg-[#EA580C] text-white text-sm font-semibold hover:bg-[#C2410C] disabled:opacity-60 cursor-pointer"
            >
              {saving ? 'Saving…' : 'Save Blocker'}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
