import type { GoogleGenAI } from '@google/genai';
import { createClient, type SupabaseClient } from '@supabase/supabase-js';
import {
  getSupabaseServerConfig,
  verifyAiCaller,
  withTimeout,
  type AiHandlerResult,
} from './ai-server.ts';
import {
  DEFAULT_RAG_PER_ATTEMPT_TIMEOUT_MS,
  GeminiKeyPoolExhaustedError,
  executeWithGeminiKeyFailover,
  parseGeminiApiKeys,
  redactPotentialApiKeys,
} from './gemini-keys.ts';
import {
  getWorkingAiKeyStateFromDb,
  persistWorkingAiKeyIndexNonBlocking,
} from './gemini-keys-db.ts';
import { buildAllErpSnapshotRagChunks, trimAtWordBoundary } from './erp-rag.ts';
import type { ErpCompactDigest } from './jadan-erp.ts';
import { CURING_RULES, HOLD_POINTS, ROUTINE_BLOCKS } from './jcg-standards.ts';

export const RAG_EMBEDDING_MODEL = 'gemini-embedding-2';
export const RAG_EMBEDDING_DIM = 768;
export const RAG_EMBED_TIMEOUT_MS = DEFAULT_RAG_PER_ATTEMPT_TIMEOUT_MS;
export const RAG_RETRIEVE_TOTAL_TIMEOUT_MS = 4_000;
export const RAG_RPC_TIMEOUT_MS = 3_000;
export const RAG_SYNC_TIMEOUT_MS = 45_000;
export const RAG_MAX_BACKFILL_BATCH = 16;

export type RagSourceType = 'whatsapp' | 'daily_summary' | 'blocker' | 'sop' | 'erp';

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
    code === 'PGRST202' ||
    (code === '23514' && msg.includes('source_type'))
  ) {
    return true;
  }
  return (
    msg.includes('pm_knowledge_chunks') &&
    (msg.includes('does not exist') ||
      msg.includes('schema cache') ||
      msg.includes('source_type_check'))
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
  maxChars = 3800
): string {
  if (!hits || hits.length === 0) return '';
  const lines: string[] = [];
  let total = 0;
  for (const hit of hits) {
    const tag = `[${hit.log_date || 'SOP'} | ${hit.source_type}]`;
    const bodyLimit = hit.source_type === 'erp' ? 750 : 420;
    const line = `${tag} ${trimAtWordBoundary(hit.content, bodyLimit)}`;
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
  taskType: 'RETRIEVAL_DOCUMENT' | 'RETRIEVAL_QUERY',
  options?: { signal?: AbortSignal; rethrow?: boolean; timeoutMs?: number }
): Promise<string | null> {
  const clean = text.trim().slice(0, 1600);
  if (!clean) return null;

  const invoke = (signal?: AbortSignal) =>
    ai.models.embedContent({
      model: RAG_EMBEDDING_MODEL,
      contents: clean,
      config: {
        outputDimensionality: RAG_EMBEDDING_DIM,
        taskType,
        ...(signal ? { abortSignal: signal } : {}),
      },
    });

  try {
    const res = options?.signal
      ? await invoke(options.signal)
      : await withTimeout(
          (sig) => invoke(sig),
          options?.timeoutMs ?? RAG_EMBED_TIMEOUT_MS
        );
    const values = res.embeddings?.[0]?.values;
    return formatVectorLiteral(values);
  } catch (err) {
    if (options?.rethrow) {
      throw err;
    }
    return null;
  }
}

export interface RagFailoverOptions {
  keys?: string[];
  dbActiveIndex?: number;
  dbCooldowns?: Record<string, number>;
  onWorkingIndexChange?: (newIndex: number, cooldowns: Record<string, number>) => void;
  onCooldownChange?: (cooldowns: Record<string, number>, currentIndex: number) => void;
  deadlineMs?: number;
  maxAttempts?: number;
  trackCooldowns?: boolean;
}

async function generateRagEmbeddingWithFailover(params: {
  ai?: GoogleGenAI | null;
  text: string;
  taskType: 'RETRIEVAL_DOCUMENT' | 'RETRIEVAL_QUERY';
  failover?: RagFailoverOptions;
  totalTimeoutMs?: number;
  label?: string;
}): Promise<string | null> {
  const {
    ai,
    text,
    taskType,
    failover,
    totalTimeoutMs = RAG_RETRIEVE_TOTAL_TIMEOUT_MS,
    label = 'rag-embed',
  } = params;

  const clean = text.trim().slice(0, 1600);
  if (!clean) return null;

  if (failover?.keys && failover.keys.length > 0) {
    const remainingMs =
      typeof failover.deadlineMs === 'number'
        ? failover.deadlineMs - Date.now()
        : totalTimeoutMs;
    if (remainingMs < 2_000) {
      return null;
    }
    try {
      const { result } = await executeWithGeminiKeyFailover({
        keys: failover.keys,
        dbActiveIndex: failover.dbActiveIndex,
        dbCooldowns: failover.dbCooldowns,
        onWorkingIndexChange: failover.onWorkingIndexChange,
        onCooldownChange: failover.onCooldownChange,
        totalTimeoutMs: Math.min(totalTimeoutMs, remainingMs),
        perAttemptTimeoutMs: RAG_EMBED_TIMEOUT_MS,
        ...(typeof failover.maxAttempts === 'number'
          ? { maxAttempts: failover.maxAttempts }
          : {}),
        ...(typeof failover.trackCooldowns === 'boolean'
          ? { trackCooldowns: failover.trackCooldowns }
          : {}),
        label,
        run: (client, signal) =>
          generateRagEmbedding(client, clean, taskType, {
            signal,
            rethrow: true,
          }),
      });
      return result;
    } catch (err) {
      console.warn(
        `[rag-server][${label}] Embedding skipped after failover error:`,
        err instanceof Error ? redactPotentialApiKeys(err.message) : String(err)
      );
      return null;
    }
  }

  if (ai) {
    return generateRagEmbedding(ai, clean, taskType);
  }
  return null;
}

export async function retrieveRelevantPmContext(params: {
  sb?: SupabaseClient | null;
  ai?: GoogleGenAI | null;
  queryText: string;
  siteId?: string | null;
  matchCount?: number;
  excludeSourceIds?: Set<string>;
  failover?: RagFailoverOptions;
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

  const queryEmbedding = await generateRagEmbeddingWithFailover({
    ai: params.ai,
    text: cleanQuery,
    taskType: 'RETRIEVAL_QUERY',
    failover: params.failover,
    totalTimeoutMs: RAG_RETRIEVE_TOTAL_TIMEOUT_MS,
    label: 'rag-query',
  });

  try {
    const res = await withTimeout(
      async (signal) => {
        const rpc = sb.rpc('match_pm_context', {
          query_text: cleanQuery,
          query_embedding: queryEmbedding,
          filter_site_id: params.siteId ?? null,
          match_count: Math.min(20, Math.max(1, params.matchCount ?? 8)),
        });
        const maybeAbort =
          typeof (rpc as { abortSignal?: (s: AbortSignal) => typeof rpc }).abortSignal ===
          'function'
            ? (rpc as { abortSignal: (s: AbortSignal) => typeof rpc }).abortSignal(signal)
            : rpc;
        return maybeAbort;
      },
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
  failover?: RagFailoverOptions;
}): Promise<{
  upserted: number;
  embedded: number;
  schemaReady: boolean;
  lastEmbedError?: string;
}> {
  const cleanChunks = params.chunks
    .filter((c) => c.sourceId && c.content.trim().length > 0)
    .slice(0, 25);
  if (cleanChunks.length === 0) {
    return { upserted: 0, embedded: 0, schemaReady: true };
  }

  let embeddedCount = 0;
  let lastEmbedError: string | undefined;
  let poolExhausted = false;
  let activeWorkingIndex = params.failover?.dbActiveIndex;
  const rows: Array<{
    source_type: RagSourceType;
    source_id: string;
    site_id: string | null;
    log_date: string | null;
    content: string;
    embedding: string | null;
    updated_at: string;
  }> = [];

  for (const chunk of cleanChunks) {
    let embedding: string | null = null;
    const hasBudget =
      typeof params.failover?.deadlineMs !== 'number' ||
      params.failover.deadlineMs - Date.now() > RAG_EMBED_TIMEOUT_MS + 1_500;

    if (!poolExhausted && hasBudget) {
      if (params.failover?.keys && params.failover.keys.length > 0) {
        const remainingMs =
          typeof params.failover.deadlineMs === 'number'
            ? params.failover.deadlineMs - Date.now()
            : 12_000;
        try {
          const { result, slotIndex } = await executeWithGeminiKeyFailover({
            keys: params.failover.keys,
            dbActiveIndex: activeWorkingIndex,
            dbCooldowns: params.failover.dbCooldowns,
            onWorkingIndexChange: (newIdx, cooldowns) => {
              activeWorkingIndex = newIdx;
              params.failover?.onWorkingIndexChange?.(newIdx, cooldowns);
            },
            onCooldownChange: params.failover.onCooldownChange,
            totalTimeoutMs: Math.min(12_000, Math.max(2_500, remainingMs)),
            perAttemptTimeoutMs: RAG_EMBED_TIMEOUT_MS,
            label: 'rag-sync',
            run: (client, signal) =>
              generateRagEmbedding(client, chunk.content, 'RETRIEVAL_DOCUMENT', {
                signal,
                rethrow: true,
              }),
          });
          activeWorkingIndex = slotIndex;
          embedding = result;
        } catch (err) {
          if (err instanceof GeminiKeyPoolExhaustedError) {
            poolExhausted = true;
            lastEmbedError = err.message;
          } else {
            lastEmbedError =
              err instanceof Error ? redactPotentialApiKeys(err.message) : String(err);
          }
          console.warn(`[rag-server][rag-sync] Embedding failed: ${lastEmbedError}`);
        }
      } else if (params.ai) {
        embedding = await generateRagEmbedding(
          params.ai,
          chunk.content,
          'RETRIEVAL_DOCUMENT'
        );
      }
    }

    if (embedding) embeddedCount++;
    rows.push({
      source_type: chunk.sourceType,
      source_id: chunk.sourceId,
      site_id: chunk.siteId ?? null,
      log_date: chunk.logDate ?? null,
      content: trimAtWordBoundary(chunk.content, 1500),
      embedding,
      updated_at: new Date().toISOString(),
    });
  }

  const { error } = await params.sb
    .from('pm_knowledge_chunks')
    .upsert(rows, { onConflict: 'source_type,source_id' });

  if (error) {
    if (isMissingRagSchemaError(error)) {
      return { upserted: 0, embedded: 0, schemaReady: false };
    }
    throw new Error(error.message || 'Failed to store knowledge chunks.');
  }

  return {
    upserted: rows.length,
    embedded: embeddedCount,
    schemaReady: true,
    ...(lastEmbedError ? { lastEmbedError } : {}),
  };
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

  const [sitesRes, waRes, sumRes, blockerRes, erpRes] = await Promise.all([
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
      .from('blockers')
      .select('id, site_id, category, title, status, assigned_to, due_date, created_at')
      .order('created_at', { ascending: false })
      .limit(60),
    sb
      .from('erp_daily_snapshots')
      .select('snapshot_date, raw_digest')
      .order('created_at', { ascending: false })
      .limit(14),
  ]);

  if (blockerRes.error) {
    console.warn('[rag-server][rag-sync] Failed to read blockers:', blockerRes.error.message);
  }
  if (erpRes.error) {
    console.warn('[rag-server][rag-sync] Failed to read ERP snapshots:', erpRes.error.message);
  }

  const sitesList = (sitesRes.data ?? []) as { id: string; name: string }[];
  const siteNameMap = new Map(sitesList.map((s) => [s.id, s.name]));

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

  // Deduplicate historical ERP snapshots by snapshot_date (newest created_at wins)
  const seenErpDates = new Set<string>();
  for (const snap of (erpRes.data ?? []) as {
    snapshot_date: string;
    raw_digest?: ErpCompactDigest | null;
  }[]) {
    if (!snap.snapshot_date || !snap.raw_digest || seenErpDates.has(snap.snapshot_date)) {
      continue;
    }
    seenErpDates.add(snap.snapshot_date);
    const erpChunks = buildAllErpSnapshotRagChunks(
      snap.raw_digest,
      snap.snapshot_date,
      sitesList
    );
    for (const chunk of erpChunks) {
      if (!existingKeys.has(`erp:${chunk.sourceId}`)) {
        missing.push(chunk);
      }
    }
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
  const keyState = await getWorkingAiKeyStateFromDb(sb, apiKeys.length);
  const deadlineMs = Date.now() + RAG_SYNC_TIMEOUT_MS;

  try {
    const res = await upsertKnowledgeChunks({
      sb,
      chunks: batchToIndex,
      failover: {
        keys: apiKeys,
        dbActiveIndex: keyState.activeIndex,
        dbCooldowns: keyState.cooldowns,
        deadlineMs,
        onWorkingIndexChange: (newIdx, cooldowns) =>
          persistWorkingAiKeyIndexNonBlocking(sb, newIdx, apiKeys.length, cooldowns),
        onCooldownChange: (cooldowns, curIdx) =>
          persistWorkingAiKeyIndexNonBlocking(sb, curIdx, apiKeys.length, cooldowns),
      },
    });
    return {
      status: 200,
      headers: { 'Cache-Control': 'no-store' },
      body: {
        schemaReady: res.schemaReady,
        indexedNow: res.upserted,
        embeddedNow: res.embedded,
        totalIndexed: existingKeys.size + res.upserted,
        remainingEstimate,
        ...(res.lastEmbedError ? { embedWarning: res.lastEmbedError } : {}),
      },
    };
  } catch (err) {
    return {
      status: 502,
      headers: { 'Cache-Control': 'no-store' },
      body: {
        error:
          err instanceof Error
            ? redactPotentialApiKeys(err.message)
            : 'Failed to index RAG history chunks.',
      },
    };
  }
}
