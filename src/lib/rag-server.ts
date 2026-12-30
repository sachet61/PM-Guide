import type { GoogleGenAI } from '@google/genai';
import { createClient, type SupabaseClient } from '@supabase/supabase-js';
import {
  getSupabaseServerConfig,
  verifyAiCaller,
  withTimeout,
  type AiHandlerResult,
} from './ai-server.ts';
import {
  createGeminiClient,
  getRotatedGeminiKeys,
  parseGeminiApiKeys,
} from './gemini-keys.ts';
import { CURING_RULES, HOLD_POINTS, ROUTINE_BLOCKS } from './jcg-standards.ts';

export const RAG_EMBEDDING_MODEL = 'gemini-embedding-2';
export const RAG_EMBEDDING_DIM = 768;
export const RAG_EMBED_TIMEOUT_MS = 3_500;
export const RAG_RPC_TIMEOUT_MS = 3_500;
export const RAG_MAX_BACKFILL_BATCH = 12;

export type RagSourceType = 'whatsapp' | 'daily_summary' | 'blocker' | 'sop';

export interface RagChunkInput {
  sourceType: RagSourceType;
  sourceId: string;
  siteId?: string | null;
  logDate?: string | null;
  content: string;
}

export interface RagMatchHit {
  id: string;
  source_type: RagSourceType;
  source_id: string;
  site_id: string | null;
  log_date: string | null;
  content: string;
  score: number;
}

export function formatVectorLiteral(values: unknown): string | null {
  if (!Array.isArray(values) || values.length !== RAG_EMBEDDING_DIM) {
    return null;
  }
  const clean: number[] = [];
  for (let i = 0; i < values.length; i++) {
    const num = Number(values[i]);
    if (!Number.isFinite(num)) return null;
    clean.push(Number(num.toFixed(6)));
  }
  return `[${clean.join(',')}]`;
}

export function isMissingRagSchemaError(err: unknown): boolean {
  if (!err || typeof err !== 'object') return false;
  const obj = err as { code?: unknown; message?: unknown; details?: unknown };
  const code = typeof obj.code === 'string' ? obj.code : '';
  const msg = `${typeof obj.message === 'string' ? obj.message : ''} ${
    typeof obj.details === 'string' ? obj.details : ''
  }`.toLowerCase();

  if (
    code === '42P01' ||
    code === '42883' ||
    code === 'PGRST205' ||
    code === 'PGRST202'
  ) {
    return true;
  }
  return (
    msg.includes('pm_knowledge_chunks') &&
    (msg.includes('does not exist') || msg.includes('schema cache'))
  ) || (
    msg.includes('match_pm_context') &&
    (msg.includes('does not exist') || msg.includes('schema cache'))
  );
}

export function buildWhatsappChunkContent(input: {
  receivedAt?: string | null;
  siteName?: string | null;
  sender?: string | null;
  groupName?: string | null;
  messageText?: string | null;
  aiSummary?: string | null;
  aiWatchout?: string | null;
}): string {
  const datePart = (input.receivedAt || '').slice(0, 10) || 'UnknownDate';
  const sitePart = (input.siteName || '').trim() || 'General';
  const senderPart = (input.sender || '').trim() || 'Unknown';
  const groupPart = (input.groupName || '').trim();
  const bodyPart = (input.messageText || '').trim().replace(/\s+/g, ' ').slice(0, 320);
  const summaryPart = (input.aiSummary || '').trim().slice(0, 180);
  const watchPart = (input.aiWatchout || '').trim().slice(0, 140);

  return [
    `[${datePart}] [${sitePart}] ${senderPart}${groupPart ? ` (${groupPart})` : ''}:`,
    bodyPart,
    summaryPart ? `Summary: ${summaryPart}` : '',
    watchPart ? `Watch-out: ${watchPart}` : '',
  ]
    .filter(Boolean)
    .join(' ')
    .slice(0, 750);
}

export function buildDailySummaryChunkContent(input: {
  logDate: string;
  generalLog?: string | null;
  ceoNotes?: string | null;
  tomorrowPriorities?: string | null;
}): string {
  const general = (input.generalLog || '').trim().replace(/\s+/g, ' ').slice(0, 320);
  const ceo = (input.ceoNotes || '').trim().replace(/\s+/g, ' ').slice(0, 180);
  const tomorrow = (input.tomorrowPriorities || '').trim().replace(/\s+/g, ' ').slice(0, 220);

  return [
    `[${input.logDate}] Daily PM Summary:`,
    general ? `Log: ${general}` : '',
    ceo ? `CEO/Simon: ${ceo}` : '',
    tomorrow ? `Tomorrow Priorities: ${tomorrow}` : '',
  ]
    .filter(Boolean)
    .join(' ')
    .slice(0, 750);
}

export function buildBlockerChunkContent(input: {
  siteName?: string | null;
  category?: string | null;
  title?: string | null;
  status?: string | null;
  assignedTo?: string | null;
  dueDate?: string | null;
}): string {
  return [
    `Blocker (${input.status || 'Open'}) [${input.siteName || 'General'}] [${input.category || 'General'}]:`,
    (input.title || '').trim().slice(0, 220),
    input.assignedTo ? `Owner: ${input.assignedTo}` : '',
    input.dueDate ? `Due: ${input.dueDate}` : '',
  ]
    .filter(Boolean)
    .join(' ')
    .slice(0, 500);
}

export function buildStaticSopChunks(): RagChunkInput[] {
  const curingText = Object.values(CURING_RULES)
    .map(
      (r) =>
        `${r.elementType}: deshutter ${r.deshutterDays}d, cure ${r.curingDays}d, ponding ${r.pondingDays}d (${r.note})`
    )
    .join(' | ');

  const routineText = ROUTINE_BLOCKS.map(
    (b) => `${b.time} ${b.blockName}: ${b.items.map((i) => i.title).join('; ')}`
  ).join(' | ');

  const chunks: RagChunkInput[] = [
    {
      sourceType: 'sop',
      sourceId: 'sop-curing-rules',
      content: `JCG Curing & Deshuttering SOP: ${curingText}`.slice(0, 750),
    },
    {
      sourceType: 'sop',
      sourceId: 'sop-daily-routine',
      content: `JCG Daily Routine Schedule: ${routineText}`.slice(0, 750),
    },
  ];

  for (const hp of HOLD_POINTS) {
    chunks.push({
      sourceType: 'sop',
      sourceId: `sop-${hp.code.toLowerCase()}`,
      content: `${hp.code} ${hp.title} (${hp.timing}): ${hp.items.map((i) => i.label).join('; ')}`.slice(
        0,
        750
      ),
    });
  }

  return chunks;
}

export function formatRagHitsForPrompt(
  hits: RagMatchHit[],
  maxChars = 1500
): string {
  if (!hits || hits.length === 0) return '';
  const lines: string[] = [];
  let total = 0;
  for (const hit of hits) {
    const tag = `[${hit.log_date || 'SOP'} | ${hit.source_type}]`;
    const line = `${tag} ${hit.content.trim().slice(0, 320)}`;
    if (total + line.length + 1 > maxChars) break;
    lines.push(line);
    total += line.length + 1;
  }
  return lines.join('\n');
}

function createServiceSupabaseClient(): SupabaseClient | null {
  const supaCfg = getSupabaseServerConfig();
  const serviceKey = (process.env.SUPABASE_SERVICE_ROLE_KEY || '').trim();
  if (!supaCfg || !serviceKey) return null;
  return createClient(supaCfg.url, serviceKey, {
    auth: { persistSession: false, autoRefreshToken: false },
  });
}

export async function generateRagEmbedding(
  ai: GoogleGenAI,
  text: string,
  taskType: 'RETRIEVAL_DOCUMENT' | 'RETRIEVAL_QUERY'
): Promise<string | null> {
  const clean = text.trim().slice(0, 1200);
  if (!clean) return null;

  try {
    const res = await withTimeout(
      () =>
        ai.models.embedContent({
          model: RAG_EMBEDDING_MODEL,
          contents: clean,
          config: {
            outputDimensionality: RAG_EMBEDDING_DIM,
            taskType,
          },
        }),
      RAG_EMBED_TIMEOUT_MS
    );
    const values = res.embeddings?.[0]?.values;
    return formatVectorLiteral(values);
  } catch {
    return null;
  }
}

export async function retrieveRelevantPmContext(params: {
  sb?: SupabaseClient | null;
  ai?: GoogleGenAI | null;
  queryText: string;
  siteId?: string | null;
  matchCount?: number;
  excludeSourceIds?: Set<string>;
}): Promise<{
  hits: RagMatchHit[];
  schemaReady: boolean;
  usedVector: boolean;
}> {
  const cleanQuery = params.queryText.trim().slice(0, 400);
  const sb = params.sb ?? createServiceSupabaseClient();
  if (!cleanQuery || !sb) {
    return { hits: [], schemaReady: Boolean(sb), usedVector: false };
  }

  let queryEmbedding: string | null = null;
  if (params.ai) {
    queryEmbedding = await generateRagEmbedding(params.ai, cleanQuery, 'RETRIEVAL_QUERY');
  }

  try {
    const res = await withTimeout(
      async () =>
        sb.rpc('match_pm_context', {
          query_text: cleanQuery,
          query_embedding: queryEmbedding,
          filter_site_id: params.siteId ?? null,
          match_count: Math.min(10, Math.max(1, params.matchCount ?? 6)),
        }),
      RAG_RPC_TIMEOUT_MS
    );

    if (res.error) {
      if (isMissingRagSchemaError(res.error)) {
        return { hits: [], schemaReady: false, usedVector: false };
      }
      return { hits: [], schemaReady: true, usedVector: Boolean(queryEmbedding) };
    }

    const rawHits = Array.isArray(res.data) ? (res.data as RagMatchHit[]) : [];
    const filtered = params.excludeSourceIds?.size
      ? rawHits.filter((h) => !params.excludeSourceIds!.has(h.source_id))
      : rawHits;

    return {
      hits: filtered,
      schemaReady: true,
      usedVector: Boolean(queryEmbedding),
    };
  } catch {
    return { hits: [], schemaReady: true, usedVector: false };
  }
}

export async function upsertKnowledgeChunks(params: {
  sb: SupabaseClient;
  ai?: GoogleGenAI | null;
  chunks: RagChunkInput[];
}): Promise<{ upserted: number; embedded: number; schemaReady: boolean }> {
  const cleanChunks = params.chunks
    .filter((c) => c.sourceId && c.content.trim().length > 0)
    .slice(0, 15);
  if (cleanChunks.length === 0) {
    return { upserted: 0, embedded: 0, schemaReady: true };
  }

  let embeddedCount = 0;
  const rows = await Promise.all(
    cleanChunks.map(async (chunk) => {
      const embedding = params.ai
        ? await generateRagEmbedding(params.ai, chunk.content, 'RETRIEVAL_DOCUMENT')
        : null;
      if (embedding) embeddedCount++;
      return {
        source_type: chunk.sourceType,
        source_id: chunk.sourceId,
        site_id: chunk.siteId ?? null,
        log_date: chunk.logDate ?? null,
        content: chunk.content.trim().slice(0, 800),
        embedding,
        updated_at: new Date().toISOString(),
      };
    })
  );

  const { error } = await params.sb
    .from('pm_knowledge_chunks')
    .upsert(rows, { onConflict: 'source_type,source_id' });

  if (error) {
    if (isMissingRagSchemaError(error)) {
      return { upserted: 0, embedded: 0, schemaReady: false };
    }
    throw new Error(error.message || 'Failed to store knowledge chunks.');
  }

  return { upserted: rows.length, embedded: embeddedCount, schemaReady: true };
}

export async function handleRagSyncRequest(params: {
  method: string;
  headers: Record<string, string | string[] | undefined>;
  clientIp?: string;
}): Promise<AiHandlerResult> {
  const { method, headers, clientIp = 'unknown' } = params;
  const auth = await verifyAiCaller(headers, clientIp);
  if (!auth.ok) {
    return {
      status: auth.status ?? 401,
      headers: { 'Cache-Control': 'no-store' },
      body: { error: auth.error ?? 'Authentication required.' },
    };
  }

  const sb = createServiceSupabaseClient();
  if (!sb) {
    return {
      status: 503,
      headers: { 'Cache-Control': 'no-store' },
      body: {
        error:
          'Server Supabase credentials are missing. Set SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY.',
      },
    };
  }

  if (method === 'GET') {
    const countRes = await sb
      .from('pm_knowledge_chunks')
      .select('id', { count: 'exact', head: true });

    if (countRes.error) {
      if (isMissingRagSchemaError(countRes.error)) {
        return {
          status: 200,
          headers: { 'Cache-Control': 'no-store' },
          body: { schemaReady: false, totalChunks: 0 },
        };
      }
      return {
        status: 502,
        headers: { 'Cache-Control': 'no-store' },
        body: { error: 'Unable to query RAG knowledge table.' },
      };
    }

    return {
      status: 200,
      headers: { 'Cache-Control': 'no-store' },
      body: {
        schemaReady: true,
        totalChunks: countRes.count ?? 0,
      },
    };
  }

  if (method !== 'POST') {
    return {
      status: 405,
      headers: { 'Cache-Control': 'no-store', Allow: 'GET, POST' },
      body: { error: 'Method not allowed.' },
    };
  }

  const existingRes = await sb
    .from('pm_knowledge_chunks')
    .select('source_type, source_id')
    .limit(2500);

  if (existingRes.error) {
    if (isMissingRagSchemaError(existingRes.error)) {
      return {
        status: 200,
        headers: { 'Cache-Control': 'no-store' },
        body: {
          schemaReady: false,
          indexedNow: 0,
          totalIndexed: 0,
          remainingEstimate: 0,
          note: 'Run the Phase 3 SQL migration in Supabase SQL Editor first.',
        },
      };
    }
    return {
      status: 502,
      headers: { 'Cache-Control': 'no-store' },
      body: { error: 'Failed to inspect existing RAG chunks.' },
    };
  }

  const existingKeys = new Set(
    ((existingRes.data ?? []) as { source_type: string; source_id: string }[]).map(
      (r) => `${r.source_type}:${r.source_id}`
    )
  );

  const [sitesRes, waRes, sumRes, blockerRes] = await Promise.all([
    sb.from('sites').select('id, name'),
    sb
      .from('whatsapp_inbox')
      .select('id, sender, group_name, message_text, received_at, ai_site_id, ai_site_name, ai_summary, ai_watchout')
      .in('status', ['Processed', 'Applied'])
      .order('received_at', { ascending: false })
      .limit(120),
    sb
      .from('pm_daily_summaries')
      .select('log_date, general_log, ceo_simon_sync_notes, tomorrow_priorities')
      .order('log_date', { ascending: false })
      .limit(45),
    sb
      .from('pm_blockers')
      .select('id, site_id, category, title, status, assigned_to, due_date, created_at')
      .order('created_at', { ascending: false })
      .limit(60),
  ]);

  const siteNameMap = new Map(
    ((sitesRes.data ?? []) as { id: string; name: string }[]).map((s) => [s.id, s.name])
  );

  const missing: RagChunkInput[] = [];

  for (const sop of buildStaticSopChunks()) {
    if (!existingKeys.has(`sop:${sop.sourceId}`)) {
      missing.push(sop);
    }
  }

  for (const row of (sumRes.data ?? []) as {
    log_date: string;
    general_log: string;
    ceo_simon_sync_notes: string;
    tomorrow_priorities: string;
  }[]) {
    if (existingKeys.has(`daily_summary:${row.log_date}`)) continue;
    const content = buildDailySummaryChunkContent({
      logDate: row.log_date,
      generalLog: row.general_log,
      ceoNotes: row.ceo_simon_sync_notes,
      tomorrowPriorities: row.tomorrow_priorities,
    });
    if (content.length > 30) {
      missing.push({
        sourceType: 'daily_summary',
        sourceId: row.log_date,
        logDate: row.log_date,
        content,
      });
    }
  }

  for (const b of (blockerRes.data ?? []) as {
    id: string;
    site_id: string | null;
    category: string;
    title: string;
    status: string;
    assigned_to: string;
    due_date: string | null;
    created_at: string;
  }[]) {
    if (existingKeys.has(`blocker:${b.id}`)) continue;
    missing.push({
      sourceType: 'blocker',
      sourceId: b.id,
      siteId: b.site_id,
      logDate: (b.created_at || '').slice(0, 10) || null,
      content: buildBlockerChunkContent({
        siteName: b.site_id ? siteNameMap.get(b.site_id) : 'General',
        category: b.category,
        title: b.title,
        status: b.status,
        assignedTo: b.assigned_to,
        dueDate: b.due_date,
      }),
    });
  }

  for (const w of (waRes.data ?? []) as {
    id: string;
    sender: string;
    group_name: string;
    message_text: string;
    received_at: string;
    ai_site_id: string | null;
    ai_site_name: string;
    ai_summary: string;
    ai_watchout: string;
  }[]) {
    if (existingKeys.has(`whatsapp:${w.id}`)) continue;
    missing.push({
      sourceType: 'whatsapp',
      sourceId: w.id,
      siteId: w.ai_site_id,
      logDate: (w.received_at || '').slice(0, 10) || null,
      content: buildWhatsappChunkContent({
        receivedAt: w.received_at,
        siteName: w.ai_site_name || (w.ai_site_id ? siteNameMap.get(w.ai_site_id) : ''),
        sender: w.sender,
        groupName: w.group_name,
        messageText: w.message_text,
        aiSummary: w.ai_summary,
        aiWatchout: w.ai_watchout,
      }),
    });
  }

  const batchToIndex = missing.slice(0, RAG_MAX_BACKFILL_BATCH);
  const remainingEstimate = Math.max(0, missing.length - batchToIndex.length);

  if (batchToIndex.length === 0) {
    return {
      status: 200,
      headers: { 'Cache-Control': 'no-store' },
      body: {
        schemaReady: true,
        indexedNow: 0,
        embeddedNow: 0,
        totalIndexed: existingKeys.size,
        remainingEstimate: 0,
      },
    };
  }

  const apiKeys = parseGeminiApiKeys();
  const rotatedKeys = getRotatedGeminiKeys(apiKeys);
  const ai = rotatedKeys[0]
    ? createGeminiClient(rotatedKeys[0], RAG_EMBED_TIMEOUT_MS)
    : null;

  try {
    const res = await upsertKnowledgeChunks({ sb, ai, chunks: batchToIndex });
    return {
      status: 200,
      headers: { 'Cache-Control': 'no-store' },
      body: {
        schemaReady: res.schemaReady,
        indexedNow: res.upserted,
        embeddedNow: res.embedded,
        totalIndexed: existingKeys.size + res.upserted,
        remainingEstimate,
      },
    };
  } catch {
    return {
      status: 502,
      headers: { 'Cache-Control': 'no-store' },
      body: { error: 'Failed to index RAG history chunks.' },
    };
  }
}
