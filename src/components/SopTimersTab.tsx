import {
  Check,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  ClipboardCheck,
  Clock,
  FileText,
  Flag,
  Plus,
  RefreshCw,
  Trash2,
} from 'lucide-react';
import { useEffect, useMemo, useRef, useState, type FormEvent } from 'react';
import { computeCuringStatus, formatDateShort, getTodayISO } from '../lib/domain-utils';
import {
  getErpDocumentsForSite,
  matchErpPhasesToMilestones,
  matchErpProjectForSite,
} from '../lib/erp-rag';
import type { ErpCompactDigest } from '../lib/jadan-erp';
import {
  CURING_RULES,
  HOLD_POINTS,
  MAJOR_MILESTONES,
  type HoldPointDef,
} from '../lib/jcg-standards';
import type {
  CuringElementType,
  HoldPointStatus,
  MilestoneStatus,
  SaveState,
  Site,
  SiteCuringTimer,
  SiteHoldPoint,
  SiteMilestone,
} from '../types/database';
import { SaveIndicator } from './SaveIndicator';

type SopSubView = 'hold-points' | 'timers' | 'milestones';

interface SopTimersTabProps {
  sites: Site[];
  selectedSiteId: string;
  onSelectSiteId: (siteId: string) => void;
  activeSubView?: SopSubView;
  onSubViewChange?: (view: SopSubView) => void;
  holdPoints: SiteHoldPoint[];
  curingTimers: SiteCuringTimer[];
  milestones: SiteMilestone[];
  erpDigest?: ErpCompactDigest | null;
  onOpenErp?: () => void;
  onSaveHoldPoint: (
    record: Omit<SiteHoldPoint, 'id' | 'updated_at'>
  ) => Promise<void>;
  onAddCuringTimer: (
    record: Omit<SiteCuringTimer, 'id' | 'created_at'>
  ) => Promise<void>;
  onToggleCuringTimerCompleted: (id: string, completed: boolean) => Promise<void>;
  onDeleteCuringTimer: (id: string) => Promise<void>;
  onClearCompletedTimers?: () => Promise<void>;
  onSaveMilestone: (record: Omit<SiteMilestone, 'id'>) => Promise<void>;
}

interface HoldPointCardProps {
  def: HoldPointDef;
  siteId: string;
  records: SiteHoldPoint[];
  onSave: (record: Omit<SiteHoldPoint, 'id' | 'updated_at'>) => Promise<void>;
}

function HoldPointCard({ def, siteId, records, onSave }: HoldPointCardProps) {
  const defaultStage = def.stageOptions ? def.stageOptions[0] : 'General';
  const [stage, setStage] = useState(defaultStage);
  const existing = records.find(
    (r) => r.site_id === siteId && r.hp_code === def.code && r.floor_or_stage === stage
  );

  const [pmNotes, setPmNotes] = useState(existing?.pm_notes ?? '');
  const [saveState, setSaveState] = useState<SaveState>('idle');
  const debounceRef = useRef<number | null>(null);
  const keyRef = useRef(`${siteId}-${def.code}-${stage}`);

  useEffect(() => {
    const nextKey = `${siteId}-${def.code}-${stage}`;
    if (keyRef.current !== nextKey) {
      keyRef.current = nextKey;
      setPmNotes(existing?.pm_notes ?? '');
      setSaveState('idle');
    }
  }, [siteId, def.code, stage, existing]);

  useEffect(() => {
    return () => {
      if (debounceRef.current) window.clearTimeout(debounceRef.current);
    };
  }, []);

  const checklist = existing?.checklist_json ?? {};
  const photosVerified = existing?.photos_verified ?? false;
  const status: HoldPointStatus = existing?.status ?? 'Pending';
  const approvedAt = existing?.approved_at ?? null;
  const checkedCount = def.items.filter((i) => checklist[i.key]).length;

  const persist = async (patch: Partial<Omit<SiteHoldPoint, 'id' | 'updated_at'>>) => {
    setSaveState('saving');
    try {
      await onSave({
        site_id: siteId,
        hp_code: def.code,
        floor_or_stage: stage,
        status: patch.status ?? status,
        checklist_json: patch.checklist_json ?? checklist,
        photos_verified: patch.photos_verified ?? photosVerified,
        pm_notes: patch.pm_notes ?? pmNotes,
        approved_at: patch.approved_at !== undefined ? patch.approved_at : approvedAt,
      });
      setSaveState('saved');
    } catch {
      setSaveState('error');
    }
  };

  const handleCheckItem = async (itemKey: string, val: boolean) => {
    const nextChecklist = { ...checklist, [itemKey]: val };
    const nextStatus: HoldPointStatus =
      status === 'Approved' ? 'Approved' : 'Inspected';
    await persist({ checklist_json: nextChecklist, status: nextStatus });
  };

  const handleApprove = async () => {
    await persist({
      status: 'Approved',
      approved_at: getTodayISO(),
    });
  };

  const handleNotesChange = (value: string) => {
    setPmNotes(value);
    setSaveState('saving');
    if (debounceRef.current) window.clearTimeout(debounceRef.current);
    debounceRef.current = window.setTimeout(() => {
      persist({ pm_notes: value });
    }, 500);
  };

  return (
    <article className="bg-white border border-slate-200 rounded-2xl p-4 sm:p-5 space-y-4">
      <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-3">
        <div>
          <div className="flex flex-wrap items-center gap-2 text-xs">
            <span className="font-mono font-semibold text-[#C2410C]">{def.code}</span>
            <span aria-hidden="true" className="text-slate-400">
              ·
            </span>
            <span className="text-slate-600">{def.timing}</span>
            <span aria-hidden="true" className="text-slate-400">
              ·
            </span>
            <span className="tabular-nums text-slate-600">
              {checkedCount}/{def.items.length} checked
            </span>
          </div>
          <h3 className="text-lg font-bold text-slate-900 mt-1">{def.title}</h3>
        </div>

        <div className="flex flex-wrap items-center gap-2 shrink-0">
          <SaveIndicator state={saveState} />
          <span
            className={`text-xs font-semibold px-2.5 py-1 rounded-md border ${
              status === 'Approved'
                ? 'bg-emerald-50 text-emerald-800 border-emerald-200'
                : status === 'Inspected'
                  ? 'bg-amber-50 text-amber-900 border-amber-200'
                  : 'bg-slate-100 text-slate-700 border-slate-200'
            }`}
          >
            {status === 'Approved' && approvedAt
              ? `Approved · ${formatDateShort(approvedAt)}`
              : status}
          </span>
        </div>
      </div>

      {def.stageOptions && (
        <div className="flex items-center gap-1.5 overflow-x-auto pb-1">
          {def.stageOptions.map((opt) => {
            const active = stage === opt;
            const optRec = records.find(
              (r) =>
                r.site_id === siteId && r.hp_code === def.code && r.floor_or_stage === opt
            );
            return (
              <button
                key={opt}
                type="button"
                aria-pressed={active}
                onClick={() => setStage(opt)}
                className={`min-h-[40px] px-3 rounded-lg text-xs font-semibold whitespace-nowrap shrink-0 cursor-pointer transition-colors ${
                  active
                    ? 'bg-[#0F172A] text-white'
                    : optRec?.status === 'Approved'
                      ? 'bg-emerald-50 text-emerald-800 border border-emerald-200'
                      : 'bg-slate-100 text-slate-700 hover:bg-slate-200'
                }`}
              >
                {optRec?.status === 'Approved' ? `✓ ${opt}` : opt}
              </button>
            );
          })}
        </div>
      )}

      <ul className="divide-y divide-slate-100 border border-slate-200 rounded-xl overflow-hidden">
        {def.items.map((item) => (
          <li key={item.key}>
            <label className="flex items-start gap-3 px-3.5 py-3 min-h-[48px] bg-white hover:bg-slate-50 cursor-pointer">
              <input
                type="checkbox"
                checked={Boolean(checklist[item.key])}
                onChange={(e) => handleCheckItem(item.key, e.target.checked)}
                className="mt-0.5 w-5 h-5 rounded accent-[#EA580C] shrink-0 cursor-pointer"
              />
              <span
                className={`text-sm leading-snug ${
                  checklist[item.key] ? 'text-slate-500 line-through' : 'text-slate-800'
                }`}
              >
                {item.label}
              </span>
            </label>
          </li>
        ))}
      </ul>

      <div className="space-y-3 pt-1">
        <label className="inline-flex items-center gap-2.5 min-h-[44px] cursor-pointer">
          <input
            type="checkbox"
            checked={photosVerified}
            onChange={(e) => persist({ photos_verified: e.target.checked })}
            className="w-5 h-5 rounded accent-[#EA580C] cursor-pointer"
          />
          <span className="text-sm font-semibold text-slate-800">Photos Verified</span>
        </label>

        <div>
          <label
            htmlFor={`hp-notes-${def.code}-${stage}`}
            className="block text-xs font-semibold text-slate-700 mb-1"
          >
            PM Notes ({stage})
          </label>
          <textarea
            id={`hp-notes-${def.code}-${stage}`}
            rows={2}
            value={pmNotes}
            onChange={(e) => handleNotesChange(e.target.value)}
            placeholder="Record inspection observations, deviations, or engineer sign-off remarks…"
            className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm text-slate-900 placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-[#EA580C]/30 focus:border-[#EA580C]"
          />
        </div>

        <button
          type="button"
          onClick={handleApprove}
          className="w-full sm:w-auto min-h-[44px] px-5 rounded-lg bg-[#EA580C] text-white text-sm font-semibold hover:bg-[#C2410C] transition-colors inline-flex items-center justify-center gap-2 cursor-pointer"
        >
          <CheckCircle2 className="w-4 h-4" aria-hidden="true" />
          <span>
            {status === 'Approved'
              ? 'Re-Sign Approval (Today)'
              : 'Approve Hold Point (Sign Today)'}
          </span>
        </button>
      </div>
    </article>
  );
}

export function SopTimersTab({
  sites,
  selectedSiteId,
  onSelectSiteId,
  activeSubView,
  onSubViewChange,
  holdPoints,
  curingTimers,
  milestones,
  erpDigest,
  onOpenErp,
  onSaveHoldPoint,
  onAddCuringTimer,
  onToggleCuringTimerCompleted,
  onDeleteCuringTimer,
  onClearCompletedTimers,
  onSaveMilestone,
}: SopTimersTabProps) {
  const [internalSubView, setInternalSubView] = useState<SopSubView>('hold-points');
  const subView = activeSubView ?? internalSubView;
  const setSubView = onSubViewChange ?? setInternalSubView;
  const [activeHpCode, setActiveHpCode] = useState<string>('HP-01');
  const [docsOpen, setDocsOpen] = useState(false);
  const [syncingPhases, setSyncingPhases] = useState(false);
  const [phaseSyncMessage, setPhaseSyncMessage] = useState<string | null>(null);

  // Curing form state
  const [elementType, setElementType] = useState<CuringElementType>('Slab');
  const [elementLabel, setElementLabel] = useState('');
  const [castDate, setCastDate] = useState(getTodayISO());
  const [timerError, setTimerError] = useState<string | null>(null);
  const [addingTimer, setAddingTimer] = useState(false);
  const [confirmClearCompleted, setConfirmClearCompleted] = useState(false);
  const [clearingCompleted, setClearingCompleted] = useState(false);

  const selectedSite = sites.find((s) => s.id === selectedSiteId) ?? sites[0];
  const todayISO = getTodayISO();

  const matchedErpProject = useMemo(
    () =>
      selectedSite
        ? matchErpProjectForSite(selectedSite.name, erpDigest?.activeProjects)
        : null,
    [selectedSite, erpDigest?.activeProjects]
  );

  const siteErpDocs = useMemo(
    () =>
      selectedSite ? getErpDocumentsForSite(selectedSite.name, erpDigest) : [],
    [selectedSite, erpDigest]
  );

  useEffect(() => {
    setPhaseSyncMessage(null);
  }, [selectedSite?.id]);

  const siteHoldPoints = useMemo(
    () => holdPoints.filter((h) => h.site_id === selectedSite?.id),
    [holdPoints, selectedSite?.id]
  );

  const siteTimers = useMemo(
    () => curingTimers.filter((t) => t.site_id === selectedSite?.id),
    [curingTimers, selectedSite?.id]
  );

  const siteMilestones = useMemo(() => {
    const existingMap = new Map(
      milestones
        .filter((m) => m.site_id === selectedSite?.id)
        .map((m) => [m.milestone_order, m])
    );
    return MAJOR_MILESTONES.map((tpl) => {
      const existing = existingMap.get(tpl.order);
      return (
        existing ?? {
          id: `${selectedSite?.id}-ms-${tpl.order}`,
          site_id: selectedSite?.id ?? '',
          milestone_order: tpl.order,
          milestone_name: tpl.name,
          target_date: null,
          completed_date: null,
          status: 'Pending' as MilestoneStatus,
        }
      );
    });
  }, [milestones, selectedSite?.id]);

  const activeHpDef = HOLD_POINTS.find((h) => h.code === activeHpCode) ?? HOLD_POINTS[0];
  const doneMilestones = siteMilestones.filter((m) => m.status === 'Done').length;

  const phaseSyncSuggestions = useMemo(
    () =>
      matchErpPhasesToMilestones({
        phases: matchedErpProject?.phases,
        currentMilestones: siteMilestones,
        fallbackDate: todayISO,
      }),
    [matchedErpProject?.phases, siteMilestones, todayISO]
  );

  const handleSyncPhasesToMilestones = async () => {
    if (!selectedSite || phaseSyncSuggestions.length === 0) return;
    setSyncingPhases(true);
    setPhaseSyncMessage(null);
    try {
      for (const s of phaseSyncSuggestions) {
        const existing = siteMilestones.find((m) => m.milestone_order === s.milestoneOrder);
        await onSaveMilestone({
          site_id: selectedSite.id,
          milestone_order: s.milestoneOrder,
          milestone_name: s.milestoneName,
          target_date: existing?.target_date ?? null,
          completed_date: s.completedDate,
          status: s.nextStatus,
        });
      }
      setPhaseSyncMessage(
        `Synced ${phaseSyncSuggestions.length} matching ERP phase${phaseSyncSuggestions.length === 1 ? '' : 's'} into milestones.`
      );
    } catch (err) {
      setPhaseSyncMessage(
        err instanceof Error ? `Sync failed: ${err.message}` : 'Unable to sync ERP phases.'
      );
    } finally {
      setSyncingPhases(false);
    }
  };

  const handleTimerSubmit = async (e: FormEvent) => {
    e.preventDefault();
    if (!selectedSite) return;
    if (!elementLabel.trim()) {
      setTimerError('Enter a label such as "2nd Floor Slab".');
      return;
    }
    setTimerError(null);
    setAddingTimer(true);
    try {
      const rule = CURING_RULES[elementType];
      await onAddCuringTimer({
        site_id: selectedSite.id,
        element_type: elementType,
        element_label: elementLabel.trim(),
        cast_or_start_date: castDate,
        deshutter_days: rule.deshutterDays,
        curing_days: rule.curingDays,
        completed: false,
      });
      setElementLabel('');
    } catch (err) {
      setTimerError(err instanceof Error ? err.message : 'Unable to save timer.');
    } finally {
      setAddingTimer(false);
    }
  };

  if (!selectedSite) {
    return (
      <div className="bg-white border border-slate-200 rounded-2xl p-8 text-center text-sm text-slate-600">
        No sites available.
      </div>
    );
  }

  return (
    <div className="space-y-5">
      {/* Site Selector + Sub-view Switcher */}
      <section className="bg-white border border-slate-200 rounded-2xl p-4 sm:p-5 space-y-4">
        <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4">
          <div className="flex-1 max-w-sm">
            <label htmlFor="sop-site-select" className="block text-xs font-medium text-slate-600 mb-1">
              Selected Construction Site
            </label>
            <select
              id="sop-site-select"
              value={selectedSite.id}
              onChange={(e) => onSelectSiteId(e.target.value)}
              className="w-full min-h-[44px] rounded-lg border border-slate-300 bg-white px-3 text-sm font-semibold text-slate-900 focus:outline-none focus:ring-2 focus:ring-[#EA580C]/30 focus:border-[#EA580C]"
            >
              {sites.map((s) => (
                <option key={s.id} value={s.id}>
                  {s.name} — {s.engineer_name}
                </option>
              ))}
            </select>
          </div>

          <p className="text-xs text-slate-600 tabular-nums">
            {siteHoldPoints.filter((h) => h.status === 'Approved').length} approved hold points ·{' '}
            {siteTimers.filter((t) => !t.completed).length} active timers · {doneMilestones}/22
            milestones
          </p>
        </div>

        <div className="grid grid-cols-3 gap-1.5 bg-slate-100 p-1 rounded-xl">
          {[
            { id: 'hold-points' as const, label: 'Hold Points', icon: ClipboardCheck },
            { id: 'timers' as const, label: 'Curing Timers', icon: Clock },
            { id: 'milestones' as const, label: '22 Milestones', icon: Flag },
          ].map((tab) => {
            const Icon = tab.icon;
            const active = subView === tab.id;
            return (
              <button
                key={tab.id}
                type="button"
                aria-pressed={active}
                onClick={() => setSubView(tab.id)}
                className={`min-h-[44px] rounded-lg text-xs sm:text-sm font-semibold flex items-center justify-center gap-1.5 px-2 transition-colors whitespace-nowrap cursor-pointer ${
                  active
                    ? 'bg-white text-slate-900 shadow-sm'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                <Icon className="w-4 h-4 shrink-0 hidden sm:block" aria-hidden="true" />
                <span>{tab.label}</span>
              </button>
            );
          })}
        </div>

        {/* Synced ERP Site Scope, Schedule & Documents Strip */}
        {matchedErpProject && (
          <div className="pt-3 border-t border-slate-100 space-y-2.5">
            <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
              <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-slate-600">
                <span className="font-semibold text-slate-900">ERP Scope</span>
                {matchedErpProject.projectType && (
                  <span>{matchedErpProject.projectType}</span>
                )}
                {matchedErpProject.constructionMonths !== undefined && (
                  <span className="tabular-nums">{matchedErpProject.constructionMonths} mo</span>
                )}
                {matchedErpProject.startDate && (
                  <span className="tabular-nums">
                    Start: {formatDateShort(matchedErpProject.startDate)}
                  </span>
                )}
                {matchedErpProject.targetDate && (
                  <span className="tabular-nums font-medium text-slate-800">
                    Target: {formatDateShort(matchedErpProject.targetDate)}
                  </span>
                )}
                {matchedErpProject.phases && matchedErpProject.phases.length > 0 && (
                  <span className="tabular-nums text-[#C2410C] font-semibold">
                    {matchedErpProject.phases.length} ERP phases
                  </span>
                )}
              </div>

              {onOpenErp && (
                <button
                  type="button"
                  onClick={onOpenErp}
                  className="text-xs font-semibold text-[#C2410C] hover:underline cursor-pointer"
                >
                  Open ERP
                </button>
              )}
            </div>

            {matchedErpProject.includedObligations &&
              matchedErpProject.includedObligations.length > 0 && (
                <p className="text-xs text-slate-600 leading-relaxed">
                  <span className="font-semibold text-slate-700">Obligations:</span>{' '}
                  {matchedErpProject.includedObligations.join(' · ')}
                </p>
              )}

            {siteErpDocs.length > 0 && (
              <div>
                <button
                  type="button"
                  aria-expanded={docsOpen}
                  onClick={() => setDocsOpen((v) => !v)}
                  className="inline-flex items-center gap-1.5 text-xs font-semibold text-slate-700 hover:text-slate-900 cursor-pointer"
                >
                  <FileText className="w-3.5 h-3.5 text-[#C2410C]" aria-hidden="true" />
                  <span>
                    ERP Site Documents &amp; Drawings ({siteErpDocs.length})
                  </span>
                  {docsOpen ? (
                    <ChevronUp className="w-3.5 h-3.5" aria-hidden="true" />
                  ) : (
                    <ChevronDown className="w-3.5 h-3.5" aria-hidden="true" />
                  )}
                </button>
                {docsOpen && (
                  <ul className="mt-2 divide-y divide-slate-100 rounded-xl border border-slate-200 bg-slate-50/60 overflow-hidden">
                    {siteErpDocs.map((doc) => (
                      <li
                        key={doc.id || `${doc.name}-${doc.version}`}
                        className="px-3 py-2 text-xs flex flex-col sm:flex-row sm:items-center justify-between gap-1"
                      >
                        <div className="min-w-0">
                          <p className="font-semibold text-slate-900 truncate">{doc.name}</p>
                          <p className="text-slate-500">
                            {[doc.category, doc.kind, doc.version, doc.status]
                              .filter(Boolean)
                              .join(' · ') || 'Reference document'}
                            {doc.note ? ` — ${doc.note}` : ''}
                          </p>
                        </div>
                        <span className="text-[11px] text-slate-500 tabular-nums shrink-0">
                          {doc.uploadedAt ? formatDateShort(doc.uploadedAt.slice(0, 10)) : ''}
                          {doc.createdByName ? ` · ${doc.createdByName}` : ''}
                        </span>
                      </li>
                    ))}
                  </ul>
                )}
              </div>
            )}
          </div>
        )}
      </section>

      {/* Sub-view 1: Hold Points (HP-01 to HP-12) */}
      {subView === 'hold-points' && (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-start">
          <nav
            aria-label="Hold Point steps"
            className="lg:col-span-4 bg-white border border-slate-200 rounded-2xl p-2 flex lg:flex-col gap-1 overflow-x-auto lg:overflow-visible"
          >
            {HOLD_POINTS.map((hp) => {
              const active = hp.code === activeHpCode;
              const approvedCount = siteHoldPoints.filter(
                (r) => r.hp_code === hp.code && r.status === 'Approved'
              ).length;
              return (
                <button
                  key={hp.code}
                  type="button"
                  onClick={() => setActiveHpCode(hp.code)}
                  className={`min-h-[44px] px-3 py-2 rounded-lg text-left transition-colors shrink-0 lg:shrink flex items-center justify-between gap-2 cursor-pointer ${
                    active
                      ? 'bg-[#0F172A] text-white'
                      : 'text-slate-700 hover:bg-slate-100'
                  }`}
                >
                  <span className="text-xs sm:text-sm font-medium whitespace-nowrap lg:whitespace-normal truncate">
                    <span
                      className={`font-mono font-semibold mr-2 ${
                        active ? 'text-[#FB923C]' : 'text-[#C2410C]'
                      }`}
                    >
                      {hp.code}
                    </span>{' '}
                    <span className="hidden lg:inline">{hp.title}</span>
                  </span>
                  {approvedCount > 0 && (
                    <Check
                      className={`w-4 h-4 shrink-0 ${
                        active ? 'text-emerald-400' : 'text-emerald-700'
                      }`}
                      aria-label="Approved"
                    />
                  )}
                </button>
              );
            })}
          </nav>

          <div className="lg:col-span-8">
            <HoldPointCard
              key={`${selectedSite.id}-${activeHpDef.code}`}
              def={activeHpDef}
              siteId={selectedSite.id}
              records={siteHoldPoints}
              onSave={onSaveHoldPoint}
            />
          </div>
        </div>
      )}

      {/* Sub-view 2: Casting, Curing & De-shuttering Timers */}
      {subView === 'timers' && (
        <div className="space-y-5">
          <form
            onSubmit={handleTimerSubmit}
            className="bg-white border border-slate-200 rounded-2xl p-4 sm:p-5 space-y-4"
          >
            <h2 className="text-base font-bold text-slate-900">
              Add Curing / De-shuttering Timer
            </h2>

            <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
              <div>
                <label
                  htmlFor="timer-element-type"
                  className="block text-xs font-semibold text-slate-700 mb-1"
                >
                  Element Type
                </label>
                <select
                  id="timer-element-type"
                  value={elementType}
                  onChange={(e) => setElementType(e.target.value as CuringElementType)}
                  className="w-full min-h-[44px] rounded-lg border border-slate-300 bg-white px-3 text-sm text-slate-900 focus:outline-none focus:ring-2 focus:ring-[#EA580C]/30 focus:border-[#EA580C]"
                >
                  {(Object.keys(CURING_RULES) as CuringElementType[]).map((type) => (
                    <option key={type} value={type}>
                      {type}
                    </option>
                  ))}
                </select>
              </div>

              <div>
                <label
                  htmlFor="timer-label"
                  className="block text-xs font-semibold text-slate-700 mb-1"
                >
                  Label
                </label>
                <input
                  id="timer-label"
                  type="text"
                  value={elementLabel}
                  onChange={(e) => setElementLabel(e.target.value)}
                  placeholder="e.g., 2nd Floor Slab"
                  className="w-full min-h-[44px] rounded-lg border border-slate-300 px-3 text-sm text-slate-900 placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-[#EA580C]/30 focus:border-[#EA580C]"
                />
              </div>

              <div>
                <label
                  htmlFor="timer-cast-date"
                  className="block text-xs font-semibold text-slate-700 mb-1"
                >
                  Start / Cast Date
                </label>
                <input
                  id="timer-cast-date"
                  type="date"
                  value={castDate}
                  onChange={(e) => setCastDate(e.target.value)}
                  className="w-full min-h-[44px] rounded-lg border border-slate-300 px-3 text-sm text-slate-900 tabular-nums focus:outline-none focus:ring-2 focus:ring-[#EA580C]/30 focus:border-[#EA580C]"
                />
              </div>
            </div>

            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
              <p className="text-xs text-slate-600">{CURING_RULES[elementType].note}</p>
              <button
                type="submit"
                disabled={addingTimer}
                className="min-h-[44px] px-5 rounded-lg bg-[#EA580C] text-white text-sm font-semibold hover:bg-[#C2410C] disabled:opacity-60 inline-flex items-center justify-center gap-1.5 whitespace-nowrap shrink-0 cursor-pointer"
              >
                <Plus className="w-4 h-4" aria-hidden="true" />
                <span>{addingTimer ? 'Adding…' : 'Start Timer'}</span>
              </button>
            </div>

            {timerError && (
              <p role="alert" className="text-sm text-red-700 bg-red-50 border border-red-200 rounded-lg px-3 py-2">
                {timerError}
              </p>
            )}
          </form>

          {siteTimers.length === 0 ? (
            <div className="bg-white border border-slate-200 rounded-2xl p-8 text-center">
              <p className="text-sm font-semibold text-slate-800">
                No curing timers started for {selectedSite.name}.
              </p>
              <p className="mt-1 text-xs text-slate-500">
                Track slabs, staircases, columns, plaster, and beam-wall joints above.
              </p>
            </div>
          ) : (
            <div className="space-y-3">
              {onClearCompletedTimers && siteTimers.some((t) => t.completed) && (
                <div className="flex items-center justify-end gap-2">
                  {confirmClearCompleted ? (
                    <>
                      <button
                        type="button"
                        disabled={clearingCompleted}
                        onClick={async () => {
                          setClearingCompleted(true);
                          try {
                            await onClearCompletedTimers();
                            setConfirmClearCompleted(false);
                          } finally {
                            setClearingCompleted(false);
                          }
                        }}
                        className="min-h-[36px] px-3 rounded-lg bg-red-700 text-white text-xs font-semibold hover:bg-red-800 disabled:opacity-60 cursor-pointer"
                      >
                        {clearingCompleted
                          ? 'Clearing…'
                          : `Confirm Clear (${siteTimers.filter((t) => t.completed).length})`}
                      </button>
                      <button
                        type="button"
                        disabled={clearingCompleted}
                        onClick={() => setConfirmClearCompleted(false)}
                        className="min-h-[36px] px-3 rounded-lg border border-slate-200 bg-white text-slate-600 text-xs font-semibold hover:bg-slate-50 cursor-pointer"
                      >
                        Cancel
                      </button>
                    </>
                  ) : (
                    <button
                      type="button"
                      onClick={() => setConfirmClearCompleted(true)}
                      className="min-h-[36px] px-3 rounded-lg border border-slate-200 bg-white text-slate-600 text-xs font-semibold hover:bg-red-50 hover:text-red-700 hover:border-red-200 inline-flex items-center gap-1.5 cursor-pointer"
                    >
                      <Trash2 className="w-3.5 h-3.5" aria-hidden="true" />
                      <span>
                        Clear Completed ({siteTimers.filter((t) => t.completed).length})
                      </span>
                    </button>
                  )}
                </div>
              )}
              {siteTimers.map((timer) => {
                const st = computeCuringStatus(timer, todayISO);
                return (
                  <article
                    key={timer.id}
                    className={`bg-white border rounded-2xl p-4 sm:p-5 space-y-3 ${
                      timer.completed
                        ? 'border-slate-200 opacity-75'
                        : st.deshutterDue || st.curingDue
                          ? 'border-amber-400'
                          : 'border-slate-200'
                    }`}
                  >
                    <div className="flex flex-wrap items-start justify-between gap-3">
                      <div>
                        <p className="text-xs text-slate-600 tabular-nums">
                          {timer.element_type}
                          <span className="mx-1.5 text-slate-400" aria-hidden="true">
                            ·
                          </span>
                          Cast {formatDateShort(timer.cast_or_start_date)}
                          <span className="mx-1.5 text-slate-400" aria-hidden="true">
                            ·
                          </span>
                          Day {st.daysElapsed}
                        </p>
                        <h3 className="text-base font-bold text-slate-900 mt-0.5">
                          {timer.element_label}
                        </h3>
                      </div>

                      <div className="flex items-center gap-2">
                        <button
                          type="button"
                          onClick={() =>
                            onToggleCuringTimerCompleted(timer.id, !timer.completed)
                          }
                          className={`min-h-[40px] px-3.5 rounded-lg border text-xs font-semibold cursor-pointer ${
                            timer.completed
                              ? 'bg-emerald-50 border-emerald-200 text-emerald-800'
                              : 'bg-[#0F172A] border-[#0F172A] text-white hover:bg-slate-800'
                          }`}
                        >
                          {timer.completed ? 'Completed ✓' : 'Mark Completed'}
                        </button>
                        <button
                          type="button"
                          onClick={() => onDeleteCuringTimer(timer.id)}
                          aria-label={`Delete timer ${timer.element_label}`}
                          className="min-w-[40px] min-h-[40px] flex items-center justify-center rounded-lg border border-slate-200 text-slate-500 hover:text-red-700 hover:bg-red-50 cursor-pointer"
                        >
                          <Trash2 className="w-4 h-4" aria-hidden="true" />
                        </button>
                      </div>
                    </div>

                    <div className="h-2 w-full bg-slate-100 rounded-full overflow-hidden">
                      <div
                        className={`h-full rounded-full transition-all duration-200 ${
                          timer.completed
                            ? 'bg-emerald-600'
                            : st.deshutterDue || st.curingDue
                              ? 'bg-[#EA580C]'
                              : 'bg-slate-800'
                        }`}
                        style={{ width: `${st.progressPct}%` }}
                      />
                    </div>

                    <div className="grid grid-cols-1 sm:grid-cols-3 gap-2 text-xs text-slate-700 tabular-nums">
                      {st.pondingEndDate && (
                        <div>
                          <span className="text-slate-500 block">Ponding Ends</span>
                          <span className="font-semibold">
                            {formatDateShort(st.pondingEndDate)}
                          </span>
                        </div>
                      )}
                      {st.deshutterDate && (
                        <div>
                          <span className="text-slate-500 block">De-shutter Ready</span>
                          <span className="font-semibold">
                            {formatDateShort(st.deshutterDate)}
                            {!timer.completed && st.deshutterDaysLeft !== null && (
                              <span className="ml-1.5 text-[#C2410C]">
                                {st.deshutterDaysLeft <= 0
                                  ? '(Due)'
                                  : `(${st.deshutterDaysLeft}d left)`}
                              </span>
                            )}
                          </span>
                        </div>
                      )}
                      <div>
                        <span className="text-slate-500 block">
                          {timer.element_type === 'Beam-Wall Joint'
                            ? 'Joint Packing Ready'
                            : 'Curing Complete'}
                        </span>
                        <span className="font-semibold">
                          {formatDateShort(st.curingCompleteDate)}
                          {!timer.completed && (
                            <span className="ml-1.5 text-[#C2410C]">
                              {st.curingDaysLeft <= 0
                                ? '(Due)'
                                : `(${st.curingDaysLeft}d left)`}
                            </span>
                          )}
                        </span>
                      </div>
                    </div>
                  </article>
                );
              })}
            </div>
          )}
        </div>
      )}

      {/* Sub-view 3: Synced ERP Phases + 22 Major Milestones */}
      {subView === 'milestones' && (
        <div className="space-y-4">
          {matchedErpProject?.phases && matchedErpProject.phases.length > 0 && (
            <section className="bg-white border border-slate-200 rounded-2xl overflow-hidden">
              <div className="px-4 sm:px-5 py-4 border-b border-slate-200 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                <div>
                  <h2 className="text-base font-bold text-slate-900">
                    ERP Project Phases — {matchedErpProject.name}
                  </h2>
                  <p className="text-xs text-slate-600">
                    Synced read-only from Jadan ERP ({erpDigest?.snapshotDate ?? 'latest snapshot'})
                  </p>
                </div>
                <div className="flex items-center gap-2 shrink-0">
                  <button
                    type="button"
                    disabled={syncingPhases || phaseSyncSuggestions.length === 0}
                    onClick={() => void handleSyncPhasesToMilestones()}
                    className="min-h-[40px] px-3.5 rounded-lg bg-[#0F172A] text-white text-xs font-semibold hover:bg-slate-800 inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed"
                  >
                    <RefreshCw
                      className={`w-3.5 h-3.5 ${syncingPhases ? 'animate-spin' : ''}`}
                      aria-hidden="true"
                    />
                    <span>
                      {phaseSyncSuggestions.length > 0
                        ? `Sync ${phaseSyncSuggestions.length} to Milestones`
                        : 'Up to Date'}
                    </span>
                  </button>
                </div>
              </div>

              {phaseSyncMessage && (
                <div
                  role="status"
                  className="px-4 sm:px-5 py-2.5 bg-emerald-50 border-b border-emerald-100 text-xs font-medium text-emerald-900"
                >
                  {phaseSyncMessage}
                </div>
              )}

              <ul className="divide-y divide-slate-100">
                {matchedErpProject.phases.map((phase, idx) => (
                  <li
                    key={`${phase.name}-${idx}`}
                    className="px-4 sm:px-5 py-3 flex flex-col sm:flex-row sm:items-center justify-between gap-2 text-xs"
                  >
                    <div className="min-w-0">
                      <p className="text-sm font-semibold text-slate-900">{phase.name}</p>
                      {(phase.startDate || phase.targetDate || phase.completedDate) && (
                        <p className="text-slate-500 tabular-nums">
                          {phase.startDate ? `Start ${formatDateShort(phase.startDate)}` : ''}
                          {phase.targetDate ? ` · Target ${formatDateShort(phase.targetDate)}` : ''}
                          {phase.completedDate ? ` · Done ${formatDateShort(phase.completedDate)}` : ''}
                        </p>
                      )}
                    </div>
                    <div className="flex items-center gap-2 shrink-0 tabular-nums">
                      {phase.progress !== undefined && (
                        <span className="font-mono text-slate-600 font-semibold">
                          {phase.progress}%
                        </span>
                      )}
                      <span
                        className={`px-2 py-0.5 rounded font-semibold ${
                          /complete|done|finished|approved/i.test(phase.status)
                            ? 'bg-emerald-50 text-emerald-800 border border-emerald-200'
                            : /progress|active|ongoing|started/i.test(phase.status)
                              ? 'bg-amber-50 text-amber-900 border border-amber-200'
                              : 'bg-slate-100 text-slate-700 border border-slate-200'
                        }`}
                      >
                        {phase.status}
                      </span>
                    </div>
                  </li>
                ))}
              </ul>
            </section>
          )}

          <section className="bg-white border border-slate-200 rounded-2xl overflow-hidden">
          <div className="px-4 sm:px-5 py-4 border-b border-slate-200 flex items-center justify-between gap-3">
            <div>
              <h2 className="text-base font-bold text-slate-900">
                22 Major Milestones — {selectedSite.name}
              </h2>
              <p className="text-xs text-slate-600 tabular-nums">
                {doneMilestones} / 22 completed
              </p>
            </div>
            <div className="w-28 sm:w-40 h-2 bg-slate-100 rounded-full overflow-hidden">
              <div
                className="h-full bg-emerald-700 rounded-full transition-all duration-200"
                style={{ width: `${Math.round((doneMilestones / 22) * 100)}%` }}
              />
            </div>
          </div>

          <ul className="divide-y divide-slate-100">
            {siteMilestones.map((m) => (
              <li
                key={m.milestone_order}
                className="px-4 sm:px-5 py-3 flex flex-col sm:flex-row sm:items-center justify-between gap-3"
              >
                <div className="flex items-start gap-3 min-w-0">
                  <span className="font-mono text-xs tabular-nums text-slate-500 pt-0.5 w-6 shrink-0">
                    {String(m.milestone_order).padStart(2, '0')}
                  </span>
                  <span
                    className={`text-sm font-medium ${
                      m.status === 'Done' ? 'text-slate-500 line-through' : 'text-slate-900'
                    }`}
                  >
                    {m.milestone_name}
                  </span>
                </div>

                <div className="flex items-center gap-2 sm:shrink-0 pl-9 sm:pl-0">
                  <label htmlFor={`ms-status-${m.milestone_order}`} className="sr-only">
                    Status for {m.milestone_name}
                  </label>
                  <select
                    id={`ms-status-${m.milestone_order}`}
                    value={m.status}
                    onChange={(e) => {
                      const nextStatus = e.target.value as MilestoneStatus;
                      onSaveMilestone({
                        site_id: selectedSite.id,
                        milestone_order: m.milestone_order,
                        milestone_name: m.milestone_name,
                        target_date: m.target_date,
                        completed_date:
                          nextStatus === 'Done' ? m.completed_date || todayISO : null,
                        status: nextStatus,
                      });
                    }}
                    className={`min-h-[40px] rounded-lg border px-2.5 text-xs font-semibold cursor-pointer ${
                      m.status === 'Done'
                        ? 'bg-emerald-50 border-emerald-200 text-emerald-800'
                        : m.status === 'In Progress'
                          ? 'bg-amber-50 border-amber-200 text-amber-900'
                          : 'bg-white border-slate-300 text-slate-700'
                    }`}
                  >
                    <option value="Pending">Pending</option>
                    <option value="In Progress">In Progress</option>
                    <option value="Done">Done</option>
                  </select>

                  <label htmlFor={`ms-date-${m.milestone_order}`} className="sr-only">
                    Completion date for {m.milestone_name}
                  </label>
                  <input
                    id={`ms-date-${m.milestone_order}`}
                    type="date"
                    value={m.completed_date ?? ''}
                    disabled={m.status !== 'Done'}
                    onChange={(e) =>
                      onSaveMilestone({
                        site_id: selectedSite.id,
                        milestone_order: m.milestone_order,
                        milestone_name: m.milestone_name,
                        target_date: m.target_date,
                        completed_date: e.target.value || null,
                        status: m.status,
                      })
                    }
                    className="min-h-[40px] rounded-lg border border-slate-300 px-2 text-xs text-slate-800 tabular-nums disabled:bg-slate-50 disabled:text-slate-400"
                  />
                </div>
              </li>
            ))}
          </ul>
        </section>
        </div>
      )}
    </div>
  );
}
