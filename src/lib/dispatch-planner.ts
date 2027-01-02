import { addDaysISO } from './domain-utils.ts';
import type {
  ErpCompactDigest,
  ErpDigestLastSiteReport,
  ErpDispatchPriority,
  ErpDispatchSlot,
  ErpEngineerDirective,
  ErpEngineerDispatch,
  ErpSiteAnalysis,
} from './jadan-erp.ts';

const WORK_START_MINUTES = 9 * 60; // 09:00 NPT
const WORK_END_MINUTES = 17 * 60; // 17:00 NPT

const PRIORITY_RANK: Record<ErpDispatchPriority, number> = {
  Pinned: 0,
  'Concrete Pour': 1,
  'Hold Point': 2,
  Blocker: 3,
  'Stale DSR': 4,
  'Routine QC': 5,
};

const POUR_RE = /\b(dhalan|pour|pouring|casting|cast\b|concret\w*|slab cast)\b/i;
const HOLD_POINT_RE =
  /\b(rebar|saria|rod|shuttering|formwork|de-?shutter|plinth|layout|boundar|excavat|piling|pressure\s*test|waterproof|slope\s*test|earthing|hold\s*point)\b/i;

function normalizeKey(value: string): string {
  return (value || '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
}

function formatMinutes(minutes: number): string {
  const clamped = Math.max(0, Math.min(23 * 60 + 59, Math.round(minutes)));
  const h = Math.floor(clamped / 60);
  const m = clamped % 60;
  return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}`;
}

function clusterForSite(location: string, projectName: string): string {
  const raw = (location || '').trim();
  if (raw) {
    const seg = raw.split(/[,/|–-]/)[0]?.trim() || raw;
    if (seg.length >= 2) return seg.slice(0, 36);
  }
  const firstWord = (projectName || '').trim().split(/\s+/)[0] || '';
  return firstWord.length >= 3 ? firstWord.slice(0, 30) : 'General';
}

function classifyTomorrowPriority(
  rep: ErpDigestLastSiteReport | undefined,
  analysis: ErpSiteAnalysis | undefined,
  todaySlot: ErpDispatchSlot | undefined,
  isMissingToday: boolean
): ErpDispatchPriority {
  const tomorrowText = (rep?.workPlanTomorrow ?? []).join(' ');
  const combinedFallback = [
    tomorrowText,
    analysis?.concreteDetected.detected ? analysis.concreteDetected.summary : '',
    analysis?.headline ?? '',
  ]
    .filter(Boolean)
    .join(' ');

  if (POUR_RE.test(tomorrowText) || (analysis?.concreteDetected.detected && POUR_RE.test(analysis.concreteDetected.summary || ''))) {
    return 'Concrete Pour';
  }
  const sopCodes = analysis?.matchedSopCodes ?? todaySlot?.sopCodes ?? [];
  if (HOLD_POINT_RE.test(tomorrowText) || sopCodes.some((c) => /^HP-\d{2}/.test(c))) {
    return 'Hold Point';
  }
  if (rep?.problems?.trim() || todaySlot?.priorityTag === 'Blocker') {
    return 'Blocker';
  }
  if (isMissingToday || (rep?.isTodayMissing && (rep.daysSinceLastReport ?? 0) >= 1)) {
    return 'Stale DSR';
  }
  if (POUR_RE.test(combinedFallback) && !tomorrowText) {
    return 'Hold Point';
  }
  return 'Routine QC';
}

export interface BuildTomorrowEngineerPlanInput {
  snapshotDate: string;
  digest: ErpCompactDigest | null | undefined;
  todayDispatches: ErpEngineerDispatch[];
  todayDirectives?: ErpEngineerDirective[];
}

export interface TomorrowEngineerPlanResult {
  targetDate: string;
  engineerDispatches: ErpEngineerDispatch[];
  engineerDirectives: ErpEngineerDirective[];
}

/**
 * Pure, browser-safe planner that builds tomorrow's 09:00–17:00 NPT
 * location-clustered engineer routes, site routines, and WhatsApp-ready
 * directives strictly from already-synced ERP data.
 *
 * Today-only manual pins are intentionally excluded so yesterday's fixed
 * appointments do not pollute tomorrow's schedule.
 */
export function buildTomorrowEngineerPlan({
  snapshotDate,
  digest,
  todayDispatches,
}: BuildTomorrowEngineerPlanInput): TomorrowEngineerPlanResult {
  const baseDate = /^\d{4}-\d{2}-\d{2}$/.test(snapshotDate)
    ? snapshotDate
    : new Date().toISOString().slice(0, 10);
  const targetDate = addDaysISO(baseDate, 1);

  if (!digest && todayDispatches.length === 0) {
    return { targetDate, engineerDispatches: [], engineerDirectives: [] };
  }

  const reportByProj = new Map<string, ErpDigestLastSiteReport>();
  for (const r of digest?.lastSiteReports ?? []) {
    reportByProj.set(normalizeKey(r.project), r);
  }

  const analysisByProj = new Map<string, ErpSiteAnalysis>();
  for (const [k, a] of Object.entries(digest?.siteAnalyses ?? {})) {
    analysisByProj.set(normalizeKey(k), a);
    if (a?.project) analysisByProj.set(normalizeKey(a.project), a);
  }

  const missingSet = new Set<string>(
    (digest?.missingTodayReports ?? []).map((m) => normalizeKey(m.project))
  );

  const todaySlotByProj = new Map<string, { engineer: string; slot: ErpDispatchSlot }>();
  for (const disp of todayDispatches) {
    for (const slot of disp.slots) {
      todaySlotByProj.set(normalizeKey(slot.project), { engineer: disp.engineer, slot });
    }
  }

  type SiteSeed = {
    project: string;
    siteId: string;
    location: string;
    cluster: string;
    rep?: ErpDigestLastSiteReport;
    analysis?: ErpSiteAnalysis;
    todaySlot?: ErpDispatchSlot;
    isMissing: boolean;
    priority: ErpDispatchPriority;
  };

  const engSites = new Map<string, SiteSeed[]>();
  const engLabel = new Map<string, string>();
  const seenSiteByEng = new Map<string, Set<string>>();

  const addSite = (
    engineerRaw: string,
    project: string,
    fallbackLocation = '',
    fallbackSiteId = ''
  ) => {
    const engineer = (engineerRaw || '').trim() || 'Unassigned';
    const engKey = normalizeKey(engineer);
    if (!engLabel.has(engKey)) engLabel.set(engKey, engineer);

    const projKey = normalizeKey(project);
    if (!projKey) return;

    const seen = seenSiteByEng.get(engKey) ?? new Set<string>();
    if (seen.has(projKey)) return;
    seen.add(projKey);
    seenSiteByEng.set(engKey, seen);

    const rep = reportByProj.get(projKey);
    const analysis = analysisByProj.get(projKey);
    const todaySlot = todaySlotByProj.get(projKey)?.slot;
    const location = fallbackLocation || rep?.location || analysis?.location || todaySlot?.location || '';
    const isMissing = missingSet.has(projKey) || Boolean(rep?.isTodayMissing);

    const list = engSites.get(engKey) ?? [];
    list.push({
      project,
      siteId: fallbackSiteId || analysis?.siteId || todaySlot?.siteId || '',
      location,
      cluster: clusterForSite(location, project),
      rep,
      analysis,
      todaySlot,
      isMissing,
      priority: classifyTomorrowPriority(rep, analysis, todaySlot, isMissing),
    });
    engSites.set(engKey, list);
  };

  for (const proj of digest?.activeProjects ?? []) {
    addSite(proj.engineer, proj.name, proj.location || '');
  }
  for (const disp of todayDispatches) {
    for (const slot of disp.slots) {
      addSite(disp.engineer, slot.project, slot.location || '', slot.siteId || '');
    }
  }

  const engineerDispatches: ErpEngineerDispatch[] = [];

  for (const [engKey, candidates] of engSites.entries()) {
    const engineer = engLabel.get(engKey) ?? 'Unassigned';
    if (candidates.length === 0) continue;

    // Order location clusters by highest-priority site first for efficient morning-to-evening route
    const clusterRank = new Map<string, number>();
    for (const c of candidates) {
      const cur = clusterRank.get(c.cluster) ?? 99;
      if (PRIORITY_RANK[c.priority] < cur) {
        clusterRank.set(c.cluster, PRIORITY_RANK[c.priority]);
      }
    }

    const ordered = [...candidates].sort((a, b) => {
      const cA = clusterRank.get(a.cluster) ?? 99;
      const cB = clusterRank.get(b.cluster) ?? 99;
      if (cA !== cB) return cA - cB;
      if (a.cluster !== b.cluster) return a.cluster.localeCompare(b.cluster);
      return PRIORITY_RANK[a.priority] - PRIORITY_RANK[b.priority];
    });

    const occupied: Array<{ start: number; end: number; cluster: string }> = [];
    const slots: ErpDispatchSlot[] = [];

    const fitNextWindow = (
      duration: number,
      cluster: string
    ): { start: number; end: number } | null => {
      let cursor = WORK_START_MINUTES;
      let prevCluster = '';
      if (occupied.length > 0) {
        const last = occupied[occupied.length - 1];
        cursor = last.end;
        prevCluster = last.cluster;
      }
      const gap = occupied.length === 0 ? 0 : prevCluster === cluster ? 0 : 15;
      const start = cursor + gap;
      if (start + duration <= WORK_END_MINUTES) {
        return { start, end: start + duration };
      }
      if (duration > 60 && start + 60 <= WORK_END_MINUTES) {
        return { start, end: start + 60 };
      }
      return null;
    };

    for (const c of ordered) {
      const desiredDuration =
        c.priority === 'Concrete Pour' || c.priority === 'Hold Point' ? 90 : 60;
      const fit = fitNextWindow(desiredDuration, c.cluster);
      const startM = fit ? fit.start : 16 * 60 + 30;
      const endM = fit ? fit.end : 17 * 60;
      if (fit) {
        occupied.push({ start: startM, end: endM, cluster: c.cluster });
      }
      const startTime = formatMinutes(startM);
      const endTime = formatMinutes(endM);

      const tomorrowItems = (c.rep?.workPlanTomorrow ?? []).filter(Boolean);
      const sopCodes = Array.from(
        new Set([
          ...(c.analysis?.matchedSopCodes ?? []),
          ...(c.todaySlot?.sopCodes ?? []),
        ])
      ).slice(0, 4);
      if (sopCodes.length === 0) sopCodes.push('SOP-DAILY');

      const visitReason =
        tomorrowItems[0]
          ? tomorrowItems[0].slice(0, 140)
          : c.priority === 'Concrete Pour'
            ? 'Supervise planned concrete pour (dhalan) & pre-pour checks'
            : c.priority === 'Hold Point'
              ? `${c.analysis?.stageSummary || 'Hold point QC inspection before next stage'}`
              : c.priority === 'Blocker'
                ? `Follow up blocker: ${(c.rep?.problems || c.todaySlot?.visitReason || 'open site issue').slice(0, 88)}`
                : c.priority === 'Stale DSR'
                  ? `Catch-up visit & collect pending DSR (last ${c.rep?.lastReportDate || 'none'})`
                  : c.analysis?.stageSummary
                    ? `Next-day follow-up: ${c.analysis.stageSummary}`
                    : 'Routine QC, curing & progress check';

      const dutyChecklist: string[] = [];
      for (const item of tomorrowItems.slice(0, 2)) {
        dutyChecklist.push(item);
      }
      if (c.analysis?.concreteDetected.detected) {
        const label = c.analysis.concreteDetected.elementLabel || 'recent pour';
        dutyChecklist.push(`Verify wet curing (pani halne) & formwork props for ${label}.`);
      }
      if (
        c.analysis?.materialCheck.status === 'Shortage' ||
        c.analysis?.materialCheck.status === 'Tight' ||
        (c.rep?.requirementItems?.length ?? 0) > 0
      ) {
        const matRef =
          c.rep?.requirementItems?.[0] ||
          c.analysis?.materialCheck.keyQuantities?.[0] ||
          'critical site materials';
        dutyChecklist.push(`Confirm stock & delivery ETA for: ${matRef}.`);
      }
      if (dutyChecklist.length === 0) {
        dutyChecklist.push(
          'Verify morning manpower, PPE, ongoing work quality & next-day photos.'
        );
        dutyChecklist.push(
          'Confirm curing (pani halne), material stock & tomorrow’s order before 4 PM.'
        );
      }

      const considerations: string[] = [];
      if (c.isMissing) {
        considerations.push(
          c.rep?.lastReportDate
            ? `No DSR on ${baseDate} (last ${c.rep.lastReportDate}) — collect pending report tomorrow morning.`
            : 'No ERP DSR recorded yet — file initial DSR tomorrow.'
        );
      }
      if (c.rep?.problems?.trim()) {
        considerations.push(`Open issue: ${c.rep.problems.trim().slice(0, 110)}`);
      }
      if (c.rep?.manpowerNote?.trim()) {
        considerations.push(`Last manpower: ${c.rep.manpowerNote.trim().slice(0, 80)}`);
      }
      if (c.analysis?.watchOuts?.[0]?.text && considerations.length < 3) {
        considerations.push(c.analysis.watchOuts[0].text.slice(0, 110));
      }

      slots.push({
        id: `tmr-${normalizeKey(c.project).slice(0, 14) || 'x'}-${startTime.replace(':', '')}`,
        startTime,
        endTime,
        project: c.project,
        siteId: c.siteId,
        location: c.location,
        visitReason: visitReason.slice(0, 140),
        priorityTag: c.priority,
        sourceReportDate: c.rep?.lastReportDate ?? null,
        daysSinceLastReport: c.rep?.daysSinceLastReport ?? null,
        isUsingStaleReport: Boolean(c.rep && c.rep.lastReportDate !== baseDate),
        isTodayDsrMissing: c.isMissing,
        sopCodes,
        dutyChecklist: dutyChecklist.slice(0, 3),
        considerations: considerations.slice(0, 3),
        isPinned: false,
      });
    }

    slots.sort((a, b) => a.startTime.localeCompare(b.startTime));

    const locationClusters = Array.from(
      new Set(ordered.map((c) => c.cluster).filter(Boolean))
    );
    const assignedSites = ordered.map((c) => c.project);
    const missingReports = ordered.filter((c) => c.isMissing).map((c) => c.project);

    const waLines = [
      `Good morning ${engineer} ji — Tomorrow's JCG Site Route (${targetDate}):`,
      ...slots.map((s) => {
        const loc = s.location ? ` (${s.location})` : '';
        const sop = s.sopCodes.length > 0 ? ` [${s.sopCodes.slice(0, 2).join('/')}]` : '';
        const dsrNote = s.isTodayDsrMissing ? ` (follow up pending DSR)` : '';
        return `• ${s.startTime}–${s.endTime}: ${s.project}${loc} — ${s.visitReason}${sop}${dsrNote}`;
      }),
      ...slots
        .slice(0, 3)
        .flatMap((s) => (s.dutyChecklist[0] ? [`  → ${s.project}: ${s.dutyChecklist[0]}`] : [])),
      ...(missingReports.length > 0
        ? [`Pending DSR follow-up (${baseDate}): ${missingReports.join(', ')}.`]
        : []),
      'Confirm pani halne/curing, PPE, mistri count & next-day saria/cement/baluwa/gitti order by 4 PM.',
    ];

    engineerDispatches.push({
      engineer,
      locationClusters,
      assignedSites,
      missingReports,
      pinnedCount: 0,
      slots,
      whatsappSchedule: waLines.join('\n'),
    });
  }

  engineerDispatches.sort((a, b) => {
    const aUrg = a.slots.filter(
      (s) => s.priorityTag === 'Concrete Pour' || s.priorityTag === 'Hold Point'
    ).length;
    const bUrg = b.slots.filter(
      (s) => s.priorityTag === 'Concrete Pour' || s.priorityTag === 'Hold Point'
    ).length;
    if (bUrg !== aUrg) return bUrg - aUrg;
    return b.slots.length - a.slots.length;
  });

  const engineerDirectives: ErpEngineerDirective[] = engineerDispatches.map((d) => ({
    engineer: d.engineer,
    sites: d.assignedSites,
    missingReports: d.missingReports,
    priorities: d.slots
      .slice(0, 5)
      .map((s) => `${s.startTime} ${s.project} — ${s.visitReason}`),
    watchOuts: Array.from(new Set(d.slots.flatMap((s) => s.considerations))).slice(0, 4),
    sopRefs: Array.from(new Set(d.slots.flatMap((s) => s.sopCodes))).slice(0, 6),
    sopPlan: d.slots
      .slice(0, 4)
      .map((s) => `${s.startTime}–${s.endTime} ${s.project}: ${s.dutyChecklist[0] || s.visitReason}`),
    whatsappMessage: d.whatsappSchedule,
  }));

  return {
    targetDate,
    engineerDispatches,
    engineerDirectives,
  };
}
