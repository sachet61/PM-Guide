import type {
  ErpCompactDigest,
  ErpDigestProject,
  ErpSiteAnalysis,
  ErpSiteReportEntry,
} from './jadan-erp.ts';

export interface ErpRagChunkDraft {
  sourceType: 'erp';
  sourceId: string;
  siteId: string | null;
  logDate: string | null;
  content: string;
}

export interface ErpSnapshotLikeForAi {
  snapshot_date: string;
  created_at?: string | null;
  raw_digest?: ErpCompactDigest | null;
}

export interface PmSiteRefLike {
  id: string;
  name: string;
}

const ISO_DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

/**
 * Scrubs URLs/secrets/tokens and normalizes internal whitespace.
 */
export function cleanErpTextForContext(raw: string | null | undefined): string {
  if (!raw) return '';
  return raw
    .replace(/https?:\/\/\S+/gi, '[link]')
    .replace(/AIza[0-9A-Za-z_-]{16,}/g, '[redacted]')
    .replace(/<[^>]+>/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

/**
 * Trims text without cutting words or sentences awkwardly.
 * Returns the original text untouched when it already fits within `maxLen`.
 */
export function trimAtWordBoundary(
  raw: string | null | undefined,
  maxLen: number,
  options?: { ellipsis?: boolean }
): string {
  const clean = (raw ?? '').trim();
  if (!clean || maxLen <= 0) return '';
  if (clean.length <= maxLen) return clean;

  const addEllipsis = options?.ellipsis ?? true;
  const hardLimit = addEllipsis && maxLen > 1 ? maxLen - 1 : maxLen;
  const slice = clean.slice(0, hardLimit);

  // Prefer ending on a sentence terminator if reasonably close to the limit.
  const minSentencePos = Math.floor(hardLimit * 0.6);
  let lastSentenceEnd = -1;
  for (let i = slice.length - 1; i >= minSentencePos; i--) {
    const ch = slice[i];
    if (ch === '.' || ch === '!' || ch === '?') {
      const next = clean[i + 1];
      if (!next || /\s/.test(next)) {
        lastSentenceEnd = i + 1;
        break;
      }
    }
  }
  if (lastSentenceEnd > 0) {
    return slice.slice(0, lastSentenceEnd).trim();
  }

  // Otherwise break cleanly at the last whitespace boundary.
  const lastSpace = slice.search(/\s[^\s]*$/);
  const candidate = (lastSpace > Math.floor(hardLimit * 0.35) ? slice.slice(0, lastSpace) : slice)
    .replace(/[\s,;:\-–—]+$/g, '')
    .trim();

  if (!candidate) return '';
  return addEllipsis ? `${candidate}…` : candidate;
}

export function slugifyErpKey(value: string): string {
  return value
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 48) || 'site';
}

function normalizeSiteKey(name: string): string {
  return name
    .toLowerCase()
    .replace(/\b(residence|project|site|building|house|res)\b/g, ' ')
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();
}

function getSiteAnalysesMap(digest: ErpCompactDigest): Record<string, ErpSiteAnalysis> {
  return digest.siteAnalyses ?? {};
}

function findMatchingSiteId(
  projectName: string,
  analysisSiteId: string | null | undefined,
  pmSites?: PmSiteRefLike[]
): string | null {
  if (analysisSiteId && /^[0-9a-f-]{32,36}$/i.test(analysisSiteId)) {
    return analysisSiteId;
  }
  if (!pmSites || pmSites.length === 0) return null;
  const targetNorm = normalizeSiteKey(projectName);
  if (!targetNorm) return null;
  for (const s of pmSites) {
    const siteNorm = normalizeSiteKey(s.name);
    if (!siteNorm) continue;
    if (siteNorm === targetNorm || siteNorm.includes(targetNorm) || targetNorm.includes(siteNorm)) {
      return s.id;
    }
  }
  return null;
}

function resolveProjectHistory(
  digest: ErpCompactDigest,
  projectName: string
): ErpSiteReportEntry[] {
  const targetNorm = normalizeSiteKey(projectName);
  const historyMap = digest.siteReportHistories ?? {};
  for (const [k, entries] of Object.entries(historyMap)) {
    if (normalizeSiteKey(k) === targetNorm && Array.isArray(entries) && entries.length > 0) {
      return entries.slice(0, 3);
    }
  }
  const single = (digest.lastSiteReports ?? []).find(
    (r) => normalizeSiteKey(r.project) === targetNorm
  );
  if (!single) return [];
  return [
    {
      id: `legacy-${slugifyErpKey(projectName)}`,
      date: single.lastReportDate,
      daysSinceSnapshot: single.daysSinceLastReport ?? 0,
      status: single.status,
      weather: single.weather,
      manpowerNote: single.manpowerNote,
      ...(single.manpower ? { manpower: single.manpower } : {}),
      workCompleted: single.workItems ?? [],
      workPlanToday: single.workPlanToday ?? [],
      workPlanTomorrow: single.workPlanTomorrow ?? [],
      materialStock: single.materialStock ?? [],
      receivedItems: single.receivedItems ?? [],
      consumedItems: single.consumedItems ?? [],
      receivedSummary: single.receivedSummary ?? '',
      consumedSummary: single.consumedSummary ?? '',
      requirementItems: single.requirementItems ?? [],
      problems: single.problems ?? '',
      decisions: single.decisions ?? '',
      reviewNote: single.reviewNote ?? '',
      ...(single.rawFallbackText ? { rawFallbackText: single.rawFallbackText } : {}),
    },
  ];
}

function formatCompactDsrSnippet(entry: ErpSiteReportEntry, isLatest: boolean): string {
  const parts: string[] = [];
  const head = `[${entry.date || 'undated'}${entry.status ? ` ${entry.status}` : ''}]`;
  parts.push(head);
  if (entry.manpowerNote) parts.push(`Crew: ${cleanErpTextForContext(entry.manpowerNote)}`);
  if (entry.workCompleted?.length) {
    parts.push(`Done: ${entry.workCompleted.map(cleanErpTextForContext).join('; ')}`);
  }
  if (isLatest && entry.workPlanToday?.length) {
    parts.push(`PlanToday: ${entry.workPlanToday.map(cleanErpTextForContext).join('; ')}`);
  }
  if (isLatest && entry.workPlanTomorrow?.length) {
    parts.push(`PlanTomorrow: ${entry.workPlanTomorrow.map(cleanErpTextForContext).join('; ')}`);
  }
  if (isLatest && entry.materialStock?.length) {
    parts.push(`Stock: ${entry.materialStock.map(cleanErpTextForContext).join('; ')}`);
  }
  if (isLatest && entry.receivedItems?.length) {
    parts.push(`Recv: ${entry.receivedItems.map(cleanErpTextForContext).join('; ')}`);
  }
  if (isLatest && entry.consumedItems?.length) {
    parts.push(`Used: ${entry.consumedItems.map(cleanErpTextForContext).join('; ')}`);
  }
  if (isLatest && entry.requirementItems?.length) {
    parts.push(`Req: ${entry.requirementItems.map(cleanErpTextForContext).join('; ')}`);
  }
  if (entry.problems) parts.push(`Issue: ${cleanErpTextForContext(entry.problems)}`);
  if (isLatest && entry.decisions) parts.push(`Decision: ${cleanErpTextForContext(entry.decisions)}`);
  if (isLatest && entry.rawFallbackText) {
    parts.push(`Notes: ${trimAtWordBoundary(cleanErpTextForContext(entry.rawFallbackText), 180)}`);
  }
  return parts.join(' ');
}

export function buildErpSiteRagChunk(params: {
  snapshotDate: string;
  project: ErpDigestProject;
  analysis?: ErpSiteAnalysis | null;
  history?: ErpSiteReportEntry[];
  pmSites?: PmSiteRefLike[];
}): ErpRagChunkDraft {
  const { snapshotDate, project, analysis, pmSites } = params;
  const history = params.history ?? [];
  const safeDate = ISO_DATE_RE.test(snapshotDate) ? snapshotDate : new Date().toISOString().slice(0, 10);
  const siteId = findMatchingSiteId(project.name, analysis?.siteId, pmSites);

  const lines: string[] = [
    `[ERP ${safeDate}] [${project.name}] Eng: ${analysis?.engineer || project.engineer || 'Unassigned'}${project.location ? ` · Loc: ${project.location}` : ''}`,
  ];

  if (analysis) {
    const freshness = analysis.isTodayDsrMissing
      ? analysis.latestReportDate
        ? `DSR stale (last ${analysis.latestReportDate}, ${analysis.daysSinceLastReport ?? '?'}d ago; today missing)`
        : 'No DSR filed yet'
      : `DSR filed ${analysis.latestReportDate}`;
    lines.push(`${freshness}. Priority: ${analysis.priorityTag}. Headline: ${cleanErpTextForContext(analysis.headline)}`);
    if (analysis.shiftedInterpretation) {
      lines.push(`Plan: ${cleanErpTextForContext(analysis.shiftedInterpretation)}`);
    }
    if (analysis.concreteDetected.detected) {
      lines.push(
        `Concrete: ${analysis.concreteDetected.elementLabel || analysis.concreteDetected.elementType || 'Pour'}${
          analysis.concreteDetected.estimatedCastDate ? ` (est. ${analysis.concreteDetected.estimatedCastDate})` : ''
        } ${cleanErpTextForContext(analysis.concreteDetected.summary)}`
      );
    }
    if (analysis.materialCheck.summary || analysis.materialCheck.keyQuantities.length) {
      lines.push(
        `Stock ${analysis.materialCheck.status}: ${cleanErpTextForContext(analysis.materialCheck.summary)}${
          analysis.materialCheck.keyQuantities.length
            ? ` (${analysis.materialCheck.keyQuantities.join(', ')})`
            : ''
        }`
      );
    }
    if (analysis.checklist.length) {
      lines.push(
        `Checks: ${analysis.checklist
          .slice(0, 4)
          .map((c) => `[${c.source}${c.sopCode ? ` ${c.sopCode}` : ''}] ${cleanErpTextForContext(c.text)}`)
          .join('; ')}`
      );
    }
    if (analysis.engineerDirective) {
      lines.push(`Directive: ${cleanErpTextForContext(analysis.engineerDirective)}`);
    }
  }

  if (history.length > 0) {
    lines.push(`Latest DSR: ${formatCompactDsrSnippet(history[0], true)}`);
    for (const prev of history.slice(1, 3)) {
      lines.push(`Prior DSR: ${formatCompactDsrSnippet(prev, false)}`);
    }
  } else {
    lines.push('No DSR entries recorded in ERP history.');
  }

  const content = trimAtWordBoundary(lines.join(' | '), 1480);

  return {
    sourceType: 'erp',
    sourceId: `erp-site:${safeDate}:${slugifyErpKey(project.name)}`,
    siteId,
    logDate: safeDate,
    content,
  };
}

export function buildErpRoutesRagChunk(
  digest: ErpCompactDigest,
  snapshotDate: string
): ErpRagChunkDraft | null {
  const safeDate = ISO_DATE_RE.test(snapshotDate) ? snapshotDate : digest.snapshotDate;
  const dispatch = digest.pmBriefing?.engineerDispatches ?? [];
  if (dispatch.length === 0) return null;

  const lines: string[] = [`[ERP ${safeDate}] Engineer Dispatch Routes (09:00-17:00):`];
  for (const eng of dispatch) {
    if (!eng.slots?.length) continue;
    const slotDesc = eng.slots
      .map(
        (s) =>
          `${s.startTime}-${s.endTime} ${s.project} (${s.priorityTag}${s.isTodayDsrMissing ? ', stale DSR' : ''}${
            s.isPinned ? ', PINNED' : ''
          }${s.sopCodes?.length ? `, ${s.sopCodes.join('/')}` : ''}): ${cleanErpTextForContext(s.visitReason)}`
      )
      .join(' ; ');
    lines.push(`${eng.engineer}: ${slotDesc}`);
  }

  if (lines.length <= 1) return null;
  return {
    sourceType: 'erp',
    sourceId: `erp-routes:${safeDate}`,
    siteId: null,
    logDate: safeDate,
    content: trimAtWordBoundary(lines.join(' | '), 1480),
  };
}

export function buildErpOverviewRagChunk(
  digest: ErpCompactDigest,
  snapshotDate: string
): ErpRagChunkDraft {
  const safeDate = ISO_DATE_RE.test(snapshotDate) ? snapshotDate : digest.snapshotDate;
  const m = digest.metrics;
  const allAnalyses = getSiteAnalysesMap(digest);
  const missingProjects = digest.activeProjects
    .filter((p) => {
      const a = allAnalyses[p.name];
      if (a) return a.isTodayDsrMissing;
      const lr = digest.lastSiteReports?.find(
        (r) => normalizeSiteKey(r.project) === normalizeSiteKey(p.name)
      );
      return !lr || lr.lastReportDate !== safeDate;
    })
    .map((p) => p.name);

  const concreteSites = Object.values(allAnalyses)
    .filter((a) => a.concreteDetected.detected)
    .map(
      (a) =>
        `${a.project} (${a.concreteDetected.elementLabel || a.concreteDetected.elementType || 'pour'} ${
          a.concreteDetected.estimatedCastDate || a.latestReportDate || ''
        })`
    );

  const lowStock = (digest.lowStockMaterials ?? [])
    .slice(0, 10)
    .map((s) => `${s.name}: ${s.total}/${s.minimum} ${s.unit}`);

  const awaiting = (digest.awaitingPmRecords ?? [])
    .slice(0, 8)
    .map((r) => `${r.reference} (${r.project}): ${cleanErpTextForContext(r.approvalReason)}`);

  const flags = (digest.pmBriefing?.redFlags ?? [])
    .slice(0, 8)
    .map((f) => `${f.project} [${f.severity}] ${cleanErpTextForContext(f.title)}`);

  const missingCount = m.missingReportsCount ?? missingProjects.length;
  const lines = [
    `[ERP ${safeDate}] Snapshot Overview:`,
    `Reports ${m.todayReportsCount}/${m.activeProjects}, Missing DSRs: ${missingCount}${
      missingProjects.length ? ` (${missingProjects.join(', ')})` : ''
    }, Awaiting PM: ${m.awaitingPmCount}, Low Stock: ${m.lowStockCount}, Transfers Waiting: ${m.transfersWaiting}`,
    concreteSites.length ? `Concrete pours: ${concreteSites.join('; ')}` : '',
    lowStock.length ? `Low stock items: ${lowStock.join('; ')}` : '',
    awaiting.length ? `Approvals pending: ${awaiting.join('; ')}` : '',
    flags.length ? `Red flags: ${flags.join('; ')}` : '',
    digest.pmBriefing?.simonBrief?.headline
      ? `Simon brief: ${cleanErpTextForContext(digest.pmBriefing.simonBrief.headline)}`
      : '',
  ].filter(Boolean);

  return {
    sourceType: 'erp',
    sourceId: `erp-overview:${safeDate}`,
    siteId: null,
    logDate: safeDate,
    content: trimAtWordBoundary(lines.join(' | '), 1480),
  };
}

export function buildAllErpSnapshotRagChunks(
  digest: ErpCompactDigest,
  snapshotDate: string,
  pmSites?: PmSiteRefLike[]
): ErpRagChunkDraft[] {
  const chunks: ErpRagChunkDraft[] = [buildErpOverviewRagChunk(digest, snapshotDate)];
  const routesChunk = buildErpRoutesRagChunk(digest, snapshotDate);
  if (routesChunk) chunks.push(routesChunk);

  const analyses = getSiteAnalysesMap(digest);
  for (const project of digest.activeProjects ?? []) {
    const matchedAnalysis =
      analyses[project.name] ??
      Object.values(analyses).find(
        (a) => normalizeSiteKey(a.project) === normalizeSiteKey(project.name)
      ) ??
      null;
    const history = resolveProjectHistory(digest, project.name);
    chunks.push(
      buildErpSiteRagChunk({
        snapshotDate,
        project,
        analysis: matchedAnalysis,
        history,
        pmSites,
      })
    );
  }

  return chunks;
}

/**
 * Formats a compact direct briefing of the latest ERP snapshot for AI Helper's
 * server prompt so broad cross-site questions stay grounded even when RAG hits
 * focus on specific historical threads.
 */
export function formatDirectErpBriefingForAi(
  row: ErpSnapshotLikeForAi | null | undefined,
  maxChars = 4800
): string {
  if (!row || !row.raw_digest) return '';
  const digest = row.raw_digest;
  const m = digest.metrics;
  const snapDate = row.snapshot_date || digest.snapshotDate;
  const syncedLabel = row.created_at ? ` (saved ${row.created_at.slice(0, 16).replace('T', ' ')} UTC)` : '';

  const sections: string[] = [
    `SNAPSHOT: ${snapDate}${syncedLabel}`,
    `METRICS: Reports today ${m.todayReportsCount}/${m.activeProjects}, Missing DSRs ${m.missingReportsCount ?? Math.max(0, m.activeProjects - m.todayReportsCount)}, Awaiting PM ${m.awaitingPmCount}, Low Stock ${m.lowStockCount}, Transfers Waiting ${m.transfersWaiting}`,
  ];

  const dispatch = digest.pmBriefing?.engineerDispatches ?? [];
  if (dispatch.length > 0) {
    const routeLines = dispatch
      .filter((e) => e.slots?.length > 0)
      .map(
        (e) =>
          `- ${e.engineer}: ${e.slots
            .map(
              (s) =>
                `${s.startTime}-${s.endTime} ${s.project} [${s.priorityTag}${s.isTodayDsrMissing ? '/stale' : ''}]`
            )
            .join(', ')}`
      );
    if (routeLines.length > 0) {
      sections.push(`TODAY_ROUTES:\n${routeLines.join('\n')}`);
    }
  }

  const analyses = getSiteAnalysesMap(digest);
  const siteLines: string[] = [];
  for (const proj of digest.activeProjects ?? []) {
    const a =
      analyses[proj.name] ??
      Object.values(analyses).find(
        (x) => normalizeSiteKey(x.project) === normalizeSiteKey(proj.name)
      );
    const history = resolveProjectHistory(digest, proj.name);
    const latest = history[0];
    if (a) {
      const freshness = a.isTodayDsrMissing
        ? a.latestReportDate
          ? `last ${a.latestReportDate} (${a.daysSinceLastReport ?? '?'}d ago, today missing)`
          : 'no DSR'
        : `DSR ${a.latestReportDate}`;
      const concrete = a.concreteDetected.detected
        ? ` | Concrete: ${a.concreteDetected.elementLabel || a.concreteDetected.elementType || 'yes'} (${a.concreteDetected.estimatedCastDate || a.latestReportDate || '?'})`
        : '';
      const stock =
        a.materialCheck.status !== 'Unknown'
          ? ` | Stock ${a.materialCheck.status}: ${trimAtWordBoundary(cleanErpTextForContext(a.materialCheck.summary), 95)}`
          : '';
      const nextDay =
        latest?.workPlanTomorrow?.length
          ? ` | NextDay→Today: ${trimAtWordBoundary(latest.workPlanTomorrow.map(cleanErpTextForContext).join('; '), 110)}`
          : '';
      siteLines.push(
        `- ${proj.name} (${a.engineer || proj.engineer || 'Unassigned'}, ${freshness}, ${a.priorityTag}): ${trimAtWordBoundary(cleanErpTextForContext(a.headline), 100)}${nextDay}${concrete}${stock}`
      );
    } else if (latest) {
      const work = latest.workCompleted?.length
        ? trimAtWordBoundary(latest.workCompleted.map(cleanErpTextForContext).join('; '), 100)
        : 'No work detail';
      const nextDay =
        latest.workPlanTomorrow?.length
          ? ` | NextDay→Today: ${trimAtWordBoundary(latest.workPlanTomorrow.map(cleanErpTextForContext).join('; '), 110)}`
          : '';
      siteLines.push(
        `- ${proj.name} (${proj.engineer || 'Unassigned'}, last ${latest.date}${latest.date !== snapDate ? ', today missing' : ''}): ${work}${nextDay}`
      );
    } else {
      siteLines.push(`- ${proj.name} (${proj.engineer || 'Unassigned'}, no DSR found)`);
    }
  }
  if (siteLines.length > 0) {
    sections.push(`ACTIVE_SITES (${siteLines.length}):\n${siteLines.join('\n')}`);
  }

  if (digest.lowStockMaterials?.length) {
    sections.push(
      `LOW_STOCK: ${digest.lowStockMaterials
        .slice(0, 10)
        .map((s) => `${s.name} ${s.total}/${s.minimum} ${s.unit}`)
        .join('; ')}`
    );
  }

  if (digest.awaitingPmRecords?.length) {
    sections.push(
      `AWAITING_PM: ${digest.awaitingPmRecords
        .slice(0, 8)
        .map((r) => `${r.reference} (${r.project}): ${cleanErpTextForContext(r.approvalReason)}`)
        .join('; ')}`
    );
  }

  if (digest.pmBriefing?.simonBrief?.headline) {
    sections.push(`SIMON_BRIEF: ${cleanErpTextForContext(digest.pmBriefing.simonBrief.headline)}`);
  }

  return trimAtWordBoundary(sections.join('\n\n'), maxChars);
}
