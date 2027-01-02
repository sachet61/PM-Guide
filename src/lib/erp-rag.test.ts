import assert from 'node:assert/strict';
import test from 'node:test';
import type { WorkspaceData } from '../types/database';
import { buildAiWorkspaceSnapshot } from './ai-actions.ts';
import { normalizeAndValidateSnapshot } from './ai-server.ts';
import {
  buildAllErpSnapshotRagChunks,
  formatDirectErpBriefingForAi,
  trimAtWordBoundary,
} from './erp-rag.ts';
import { sanitizeSiteAnalysis } from './erp-server.ts';
import type { ErpCompactDigest, ErpSiteAnalysis } from './jadan-erp.ts';
import { isMissingRagSchemaError } from './rag-server.ts';

function makeSampleDigest(): ErpCompactDigest {
  const thimiAnalysis: ErpSiteAnalysis = {
    project: 'Thimi Residence',
    siteId: '11111111-1111-4111-8111-111111111111',
    engineer: 'Rojal',
    location: 'Thimi, Bhaktapur',
    analyzedAt: '2027-01-01T02:00:00Z',
    modelUsed: 'gemini-3.5-flash-lite',
    sourceReportDates: ['2026-12-31', '2026-12-30'],
    latestReportDate: '2026-12-31',
    daysSinceLastReport: 1,
    isTodayDsrMissing: true,
    shiftedInterpretation:
      'Yesterday report (2026-12-31) noted 6 ground floor columns prepared for concreting. Today (2027-01-01), verify pour completion, check gunny bag curing, and confirm shuttering alignment without leaving honeycombs.',
    headline: 'Verify 6 columns concreting & curing start',
    priorityTag: 'Concrete Pour',
    stageSummary: 'GF columns concreting & compound wall',
    matchedSopCodes: ['CURING-COL', 'HP-03'],
    concreteDetected: {
      detected: true,
      elementType: 'Column/Beam',
      elementLabel: '6 GF Columns',
      estimatedCastDate: '2026-12-31',
      summary: 'Six ground floor columns scheduled for concreting on Dec 31.',
    },
    materialCheck: {
      status: 'Tight',
      summary: 'Rajdhani 30 bags left; verify replenishment for compound wall and columns.',
      keyQuantities: ['OPC Cement: 30 bags'],
    },
    checklist: [
      { source: 'SOP', sopCode: 'CURING-COL', text: 'Keep gunny bags wet for 10 days.' },
      { source: 'SOP', sopCode: 'HP-03', text: 'Check cover blocks and centering.' },
      { source: 'AI Advice', text: 'Inspect column base joints for laitance.' },
      { source: 'AI Advice', text: 'Confirm next sand delivery ticket.' },
    ],
    watchOuts: [{ source: 'AI Advice', text: 'Low OPC buffer if pour finishes today.' }],
    engineerDirective: 'Inspect Thimi first at 09:00 before moving to Sallaghari.',
    suggestedActions: [],
  };

  return {
    snapshotDate: '2027-01-01',
    generatedAt: '2027-01-01T02:00:00Z',
    diagnostics: {
      statusCounts: { Submitted: 1 },
      totalRawReports: 2,
      todayCount: 0,
      uniqueProjectsWithReports: 1,
      recentSampleDates: ['2026-12-31', '2026-12-30'],
      endpointsUsed: ['reports'],
    },
    warnings: [],
    metrics: {
      activeProjects: 1,
      totalProjects: 1,
      todayReportsCount: 0,
      missingReportsCount: 1,
      awaitingPmCount: 1,
      lowStockCount: 1,
      transfersWaiting: 0,
    },
    activeProjects: [
      {
        id: 'proj-1',
        name: 'Thimi Residence',
        code: 'THM',
        location: 'Thimi, Bhaktapur',
        engineer: 'Rojal',
        status: 'Active',
        targetDate: '2027-06-01',
      },
    ],
    siteReportHistories: {
      'Thimi Residence': [
        {
          id: 'rep-1',
          date: '2026-12-31',
          daysSinceSnapshot: 1,
          status: 'Submitted',
          weather: 'Sunny',
          manpowerNote: '4 mistri, 3 helpers',
          workCompleted: ['6 GF columns rebar tied'],
          workPlanToday: ['Pour 6 GF columns'],
          workPlanTomorrow: ['De-shutter column sides'],
          materialStock: ['OPC Cement: 30 bags'],
          receivedItems: [],
          consumedItems: ['Rebar 12mm: 140 kg'],
          receivedSummary: '',
          consumedSummary: 'Rebar 12mm: 140 kg',
          requirementItems: ['Rajdhani cement 50 bags'],
          problems: '',
          decisions: '',
          reviewNote: '',
          rawFallbackText: 'See photo https://secret.example.com/file?token=AIzaSy1234567890abcdefghi',
        },
        {
          id: 'rep-0',
          date: '2026-12-30',
          daysSinceSnapshot: 2,
          status: 'Approved',
          weather: 'Clear',
          manpowerNote: '3 mistri',
          workCompleted: ['Starter concrete completed'],
          workPlanToday: [],
          workPlanTomorrow: [],
          materialStock: [],
          receivedItems: [],
          consumedItems: [],
          receivedSummary: '',
          consumedSummary: '',
          requirementItems: [],
          problems: '',
          decisions: '',
          reviewNote: '',
        },
      ],
    },
    lowStockMaterials: [
      { name: 'OPC Cement', total: 30, minimum: 50, unit: 'bags', category: 'Cement' },
    ],
    awaitingPmRecords: [
      {
        reference: 'MR-102',
        project: 'Thimi Residence',
        approvalReason: 'Cement order 50 bags',
        status: 'Pending',
        date: '2026-12-31',
      },
    ],
    pmBriefing: {
      redFlags: [
        {
          id: 'rf-1',
          category: 'Report',
          severity: 'High',
          project: 'Thimi Residence',
          title: 'Today DSR missing',
          evidence: 'Last DSR 2026-12-31',
          assumption: '',
          suggestedActionType: 'note',
          suggestedTitle: 'Collect Thimi DSR',
        },
      ],
      procurementList: {
        items: [],
        waitingTransfersNote: '',
        summary: '',
      },
      sitePlans: [],
      engineerDispatches: [
        {
          engineer: 'Rojal',
          clusterSummary: 'Thimi cluster',
          totalVisits: 1,
          slots: [
            {
              id: 'slot-1',
              startTime: '09:00',
              endTime: '10:30',
              project: 'Thimi Residence',
              siteId: '11111111-1111-4111-8111-111111111111',
              location: 'Thimi, Bhaktapur',
              priorityTag: 'Concrete Pour',
              visitReason: 'Verify 6 columns pour',
              isUsingStaleReport: true,
              isTodayDsrMissing: true,
              sourceReportDate: '2026-12-31',
              daysSinceLastReport: 1,
              sopCodes: ['HP-03'],
              dutyChecklist: ['Check curing'],
              considerations: ['Stock tight'],
              isPinned: false,
            },
          ],
          whatsappSchedule: '09:00 Thimi Residence',
        },
      ],
      simonBrief: {
        headline: '0/1 DSR filed; Thimi concrete pour priority.',
        bullets: [],
        approvalsNeeded: [],
        escalations: [],
        copyText: '',
      },
    },
    siteAnalyses: { 'Thimi Residence': thimiAnalysis },
  } as unknown as ErpCompactDigest;
}

test('trimAtWordBoundary avoids mid-word truncation and preserves short text', () => {
  assert.equal(trimAtWordBoundary('Complete sentence here.', 100), 'Complete sentence here.');
  const longText =
    'The latest report from Dec 30 indicates work was ongoing. As no recent reports exist for Dec 31 or Jan 1, site supervisor must confirm progress immediately before pouring.';
  const trimmed = trimAtWordBoundary(longText, 90);
  assert.ok(trimmed.length <= 90);
  assert.ok(trimmed.endsWith('.') || trimmed.endsWith('…'));
  assert.ok(!trimmed.endsWith('sup…'));
  assert.ok(!trimmed.endsWith('n…'));
});

test('buildAllErpSnapshotRagChunks emits overview, routes, and scrubbed per-site chunks', () => {
  const digest = makeSampleDigest();
  const chunks = buildAllErpSnapshotRagChunks(digest, '2027-01-01', [
    { id: '11111111-1111-4111-8111-111111111111', name: 'Thimi Residence' },
  ]);

  assert.equal(chunks.length, 3);
  const overview = chunks.find((c) => c.sourceId === 'erp-overview:2027-01-01');
  const routes = chunks.find((c) => c.sourceId === 'erp-routes:2027-01-01');
  const site = chunks.find((c) => c.sourceId === 'erp-site:2027-01-01:thimi-residence');

  assert.ok(overview && overview.sourceType === 'erp');
  assert.match(overview.content, /Missing DSRs: 1 \(Thimi Residence\)/);
  assert.match(overview.content, /6 GF Columns/);

  assert.ok(routes && routes.sourceType === 'erp');
  assert.match(routes.content, /Rojal: 09:00-10:30 Thimi Residence/);

  assert.ok(site && site.sourceType === 'erp');
  assert.equal(site.siteId, '11111111-1111-4111-8111-111111111111');
  assert.match(site.content, /DSR stale/);
  assert.match(site.content, /OPC Cement: 30 bags/);
  assert.match(site.content, /Prior DSR/);
  assert.ok(!site.content.includes('secret.example.com'));
  assert.ok(!site.content.includes('AIzaSy'));
});

test('formatDirectErpBriefingForAi returns bounded structured cross-site summary', () => {
  const digest = makeSampleDigest();
  const briefing = formatDirectErpBriefingForAi(
    {
      snapshot_date: '2027-01-01',
      created_at: '2027-01-01T02:00:00Z',
      raw_digest: digest,
    },
    1800
  );
  assert.ok(briefing.length > 50 && briefing.length <= 1800);
  assert.match(briefing, /SNAPSHOT: 2027-01-01/);
  assert.match(briefing, /TODAY_ROUTES:/);
  assert.match(briefing, /Thimi Residence/);
  assert.match(briefing, /LOW_STOCK: OPC Cement 30\/50 bags/);
  assert.match(briefing, /AWAITING_PM: MR-102/);
});

test('sanitizeSiteAnalysis preserves full multi-sentence instructions beyond old 280-char cutoff', () => {
  const digest = makeSampleDigest();
  const fallback = digest.siteAnalyses!['Thimi Residence'];
  const longInterpretation =
    'The latest DSR is from December 31, 2026 (1 day ago relative to TODAY_DATE January 1, 2027). ' +
    'Inner and outer plaster work was ongoing with 4 skilled mistri and 3 unskilled workers, consuming cement and sand as reported. ' +
    'Today, verify that plaster curing is actively maintained for all completed wall faces, check plumb and line with a straight edge, ' +
    'confirm fiber mesh coverage over column-brick junctions, and verify Rajdhani cement stock covers tomorrow without interrupting plastering crew productivity.';
  assert.ok(longInterpretation.length > 420);

  const sanitized = sanitizeSiteAnalysis(
    {
      shiftedInterpretation: longInterpretation,
      headline: 'Complete plaster curing & junction mesh inspection',
      priorityTag: 'ROUTINE QC',
      stageSummary: 'Internal & external plaster ongoing on GF',
      engineerDirective:
        'Arrive by 10:30 AM, walk every external wall face for shrinkage cracks, verify gunny/water curing log, confirm exact OPC bag count with storekeeper, and share timestamped photos before leaving.',
      checklist: Array.from({ length: 8 }, (_, idx) => ({
        source: idx % 2 === 0 ? 'SOP' : 'AI Advice',
        sopCode: idx % 2 === 0 ? 'HP-07' : undefined,
        text: `Check item ${idx + 1} thoroughly with zero premature truncation.`,
      })),
    },
    fallback,
    'gemini-3.5-flash-lite'
  );

  assert.equal(sanitized.shiftedInterpretation, longInterpretation);
  assert.equal(sanitized.checklist.length, 8);
  assert.match(sanitized.engineerDirective, /timestamped photos before leaving\.$/);
});

test('isMissingRagSchemaError detects source_type check constraint violation cleanly', () => {
  assert.equal(
    isMissingRagSchemaError({
      code: '23514',
      message: 'new row for relation "pm_knowledge_chunks" violates check constraint "pm_knowledge_chunks_source_type_check"',
    }),
    true
  );
});

test('AI workspace snapshot preserves site notes and expanded WhatsApp context', () => {
  const workspace: WorkspaceData = {
    sites: [
      {
        id: 's1',
        name: 'Thimi Residence',
        engineer_name: 'Rojal',
        is_active: true,
        created_at: '2026-12-01T00:00:00Z',
      },
    ],
    routineChecks: [],
    siteLogs: [
      {
        id: 'l1',
        log_date: '2027-01-01',
        site_id: 's1',
        focus_tag: 'Dhalan',
        morning_ok: true,
        tech_drawing_ok: true,
        client_updated: false,
        erp_dsr_ok: false,
        bill_stock_ok: false,
        tomorrow_ordered: false,
        pm_log_note: 'Column pour checked at 10 AM; vibrated well.',
        audit_or_transfer_note: 'Transfer 10 bags from Sallaghari if short.',
        updated_at: '2027-01-01T05:00:00Z',
      },
    ],
    dailySummaries: [],
    blockers: [],
    holdPoints: [],
    curingTimers: [],
    milestones: [],
  };

  const waText = 'WhatsApp update: '.repeat(90);
  const snap = buildAiWorkspaceSnapshot(workspace, '2027-01-01', waText);
  assert.equal(snap.sites[0].pmNote, 'Column pour checked at 10 AM; vibrated well.');
  assert.equal(snap.sites[0].auditNote, 'Transfer 10 bags from Sallaghari if short.');
  assert.ok((snap.recentWhatsappContext?.length ?? 0) > 1000);

  const normalized = normalizeAndValidateSnapshot(snap);
  assert.equal(normalized.tooLarge, false);
  assert.equal(normalized.snapshot?.sites[0].pmNote, 'Column pour checked at 10 AM; vibrated well.');
  assert.equal(normalized.snapshot?.sites[0].auditNote, 'Transfer 10 bags from Sallaghari if short.');
  assert.ok((normalized.snapshot?.recentWhatsappContext?.length ?? 0) > 1000);
});

test('matchErpProjectForSite, getErpDocumentsForSite, and non-destructive matchErpPhasesToMilestones work accurately', async () => {
  const {
    getErpDocumentsForSite,
    matchErpPhasesToMilestones,
    matchErpProjectForSite,
  } = await import('./erp-rag.ts');

  const digest = makeSampleDigest();
  digest.activeProjects[0].projectType = 'Residential RCC';
  digest.activeProjects[0].includedObligations = ['Structural', 'Plumbing'];
  digest.activeProjects[0].phases = [
    { name: 'DPC / Plinth', status: 'Completed', progress: 100, completedDate: '2026-12-10' },
    { name: 'First Floor Slab', status: 'In Progress', progress: 50 },
    { name: 'Brickwork / Masonry', status: 'In Progress', progress: 20 },
    { name: 'Waterproofing', status: 'Pending', progress: 0 },
  ];
  digest.documents = [
    {
      id: 'd1',
      project: 'Thimi Residence',
      name: 'Column Schedule R2',
      category: 'Drawing',
      kind: 'PDF',
      status: 'Approved',
      version: 'R2',
      note: '',
      uploadedAt: '2026-12-28',
      createdByName: 'Eng',
    },
    {
      id: 'd2',
      project: 'Other Site',
      name: 'Unrelated Plan',
      category: 'Drawing',
      kind: 'PDF',
      status: 'Draft',
      version: 'R1',
      note: '',
      uploadedAt: '2026-12-28',
      createdByName: 'Eng',
    },
  ];
  digest.issueCompletionRecords = [
    {
      id: 'ic1',
      reference: 'SNG-7',
      kind: 'snag_issue',
      project: 'Thimi Residence',
      status: 'Open',
      date: '2026-12-31',
      summary: 'Crack near window sill',
      reportedBy: 'Rojal',
    },
  ];

  const matched = matchErpProjectForSite('Thimi', digest.activeProjects);
  assert.ok(matched);
  assert.equal(matched.name, 'Thimi Residence');

  const siteDocs = getErpDocumentsForSite('Thimi', digest);
  assert.equal(siteDocs.length, 1);
  assert.equal(siteDocs[0].name, 'Column Schedule R2');

  const suggestions = matchErpPhasesToMilestones({
    phases: digest.activeProjects[0].phases,
    currentMilestones: [
      { milestone_order: 2, milestone_name: 'DPC / Plinth', status: 'Done', completed_date: '2026-12-01' },
      { milestone_order: 3, milestone_name: 'First Slab', status: 'Pending', completed_date: null },
      { milestone_order: 8, milestone_name: 'Brickwork / Jodai', status: 'In Progress', completed_date: null },
      { milestone_order: 10, milestone_name: 'Waterproofing', status: 'Done', completed_date: '2026-12-05' },
    ],
    fallbackDate: '2027-01-02',
  });
  // Only First Slab (Pending -> In Progress) is proposed; Done & same-status In Progress & Pending phase are skipped
  assert.equal(suggestions.length, 1);
  assert.equal(suggestions[0].milestoneOrder, 3);
  assert.equal(suggestions[0].nextStatus, 'In Progress');
  assert.equal(suggestions[0].completedDate, null);

  // Also check RAG chunk and direct AI briefing include v4 fields
  const chunks = buildAllErpSnapshotRagChunks(digest, '2027-01-01', [
    { id: '11111111-1111-4111-8111-111111111111', name: 'Thimi Residence' },
  ]);
  const siteChunk = chunks.find((c) => c.sourceId === 'erp-site:2027-01-01:thimi-residence');
  assert.ok(siteChunk);
  assert.match(siteChunk.content, /Scope: Residential RCC/);
  assert.match(siteChunk.content, /Phases:/);
  assert.match(siteChunk.content, /Obligations: Structural, Plumbing/);

  const briefing = formatDirectErpBriefingForAi(
    { snapshot_date: '2027-01-01', created_at: '2027-01-01T02:00:00Z', raw_digest: digest },
    2600
  );
  assert.match(briefing, /DOCUMENTS \(\d+\):/);
  assert.match(briefing, /Column Schedule R2/);
  assert.match(briefing, /ISSUES_COMPLETION \(\d+\):/);
  assert.match(briefing, /SNG-7/);
});

