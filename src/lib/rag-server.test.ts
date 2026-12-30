import assert from 'node:assert/strict';
import test from 'node:test';
import {
  RAG_EMBEDDING_DIM,
  buildBlockerChunkContent,
  buildDailySummaryChunkContent,
  buildStaticSopChunks,
  buildWhatsappChunkContent,
  formatRagHitsForPrompt,
  formatVectorLiteral,
  isMissingRagSchemaError,
  retrieveRelevantPmContext,
} from './rag-server.ts';

test('formatVectorLiteral validates 768-dim vectors and rejects invalid shapes', () => {
  const valid: number[] = Array.from({ length: RAG_EMBEDDING_DIM }, (_, i) =>
    i % 2 === 0 ? 0.125 : -0.25
  );
  const formatted = formatVectorLiteral(valid);
  assert.ok(formatted?.startsWith('[0.125,-0.25,'));
  assert.ok(formatted?.endsWith(']'));

  assert.equal(formatVectorLiteral([0.1, 0.2]), null);
  assert.equal(formatVectorLiteral(null), null);

  const badNum: number[] = [...valid];
  badNum[10] = Number.NaN;
  assert.equal(formatVectorLiteral(badNum), null);
});

test('isMissingRagSchemaError accurately detects unmigrated SQL table/RPC states', () => {
  assert.equal(isMissingRagSchemaError({ code: '42P01', message: 'relation does not exist' }), true);
  assert.equal(
    isMissingRagSchemaError({
      code: 'PGRST205',
      message: "Could not find the table 'public.pm_knowledge_chunks' in the schema cache",
    }),
    true
  );
  assert.equal(
    isMissingRagSchemaError({
      code: 'PGRST202',
      message: 'Could not find the function public.match_pm_context in the schema cache',
    }),
    true
  );
  assert.equal(isMissingRagSchemaError({ code: '23505', message: 'duplicate key' }), false);
});

test('chunk builders and formatRagHitsForPrompt produce compact bounded search text', () => {
  const waText = buildWhatsappChunkContent({
    receivedAt: '2026-12-29T08:15:00.000Z',
    siteName: 'Bhaisepati',
    sender: 'Basu',
    groupName: 'JCG-Internal',
    messageText: 'Delivered 40 bags Shivam OPC cement.',
    aiSummary: '40 bags OPC delivered to Bhaisepati.',
    aiWatchout: 'Confirm ERP receipt.',
  });
  assert.match(waText, /\[2026-12-29\] \[Bhaisepati\] Basu \(JCG-Internal\)/);

  const sumText = buildDailySummaryChunkContent({
    logDate: '2026-12-29',
    generalLog: 'Slab curing ongoing at Kapan.',
    tomorrowPriorities: 'Deshutter staircase at Thimi.',
  });
  assert.match(sumText, /\[2026-12-29\] Daily PM Summary/);

  const blockerText = buildBlockerChunkContent({
    siteName: 'Thimi',
    category: 'Drawing',
    title: 'Revised stair PDF pending',
    status: 'Open',
    assignedTo: 'Rojal',
    dueDate: '2026-12-30',
  });
  assert.match(blockerText, /Blocker \(Open\) \[Thimi\] \[Drawing\]/);

  const sopChunks = buildStaticSopChunks();
  assert.ok(sopChunks.length >= 14);
  assert.equal(sopChunks[0].sourceType, 'sop');

  const promptBlock = formatRagHitsForPrompt([
    {
      id: 'h1',
      source_type: 'whatsapp',
      source_id: 'w1',
      site_id: null,
      log_date: '2026-12-10',
      content: 'Thimi client requested terrace parapet height change.',
      score: 0.88,
    },
  ]);
  assert.match(promptBlock, /\[2026-12-10 \| whatsapp\] Thimi client requested/);
});

test('retrieveRelevantPmContext degrades gracefully when SQL migration is not applied yet', async () => {
  const mockSb = {
    rpc: async () => ({
      data: null,
      error: {
        code: 'PGRST202',
        message: 'Could not find the function public.match_pm_context in the schema cache',
      },
    }),
  };

  const res = await retrieveRelevantPmContext({
    sb: mockSb as unknown as Parameters<typeof retrieveRelevantPmContext>[0]['sb'],
    ai: null,
    queryText: 'Thimi parapet height',
  });

  assert.equal(res.schemaReady, false);
  assert.deepEqual(res.hits, []);
});
