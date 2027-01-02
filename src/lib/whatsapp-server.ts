import type { GoogleGenAI } from '@google/genai';
import { createClient } from '@supabase/supabase-js';
import {
  isDuplicateBlockerAction,
  isDuplicateCuringTimerAction,
  type AiChatAction,
  type AiWorkspaceSnapshot,
} from './ai-actions.ts';
import {
  AI_SERVER_TIMEOUT_MS,
  checkRateLimit,
  getHeaderValue,
  getSupabaseServerConfig,
  timingSafeMatch,
  verifyAiCaller,
  type AiHandlerResult,
} from './ai-server.ts';
import {
  SETTINGS_DEDUPE_KEY,
  WA_SUMMARY_DRAFT_DEDUPE_KEY,
  type WhatsappDailySummaryDraft,
} from './app-settings.ts';
import {
  GeminiKeyPoolExhaustedError,
  MIN_RETRY_BUDGET_MS,
  buildGeminiInteractionRequestOptions,
  executeWithModelFallback,
  parseGeminiApiKeys,
  redactPotentialApiKeys,
} from './gemini-keys.ts';
import {
  getWorkingAiKeyStateFromDb,
  persistWorkingAiKeyIndexNonBlocking,
} from './gemini-keys-db.ts';
import { selectRelevantSkills } from './jcg-skills.ts';
import { ROUTINE_BLOCKS } from './jcg-standards.ts';
import {
  buildDailySummaryChunkContent,
  buildWhatsappChunkContent,
  formatRagHitsForPrompt,
  retrieveRelevantPmContext,
  upsertKnowledgeChunks,
  type RagChunkInput,
} from './rag-server.ts';
import { loadServerAppSettings } from './settings-server.ts';
import {
  WA_BATCH_RESPONSE_SCHEMA,
  WA_FAST_CONTEXT_HISTORY,
  WA_MAX_ATTEMPTS,
  computeWhatsappDedupeKey,
  evaluateBatchCooldown,
  extractNewWhatsappLines,
  formatDateInTimeZone,
  getGenerationConfigForModel,
  isRecentDuplicateWhatsappMessage,
  resolveCostEfficientModel,
  sanitizeWhatsappBatchResults,
  sanitizeWhatsappDailyContext,
  selectNextBatchRows,
  shouldAutoArchiveProcessedItem,
  validateWhatsappIngestPayload,
  type PendingWhatsappRow,
} from './whatsapp-batch.ts';
import {
  formatSelfWhatsappSender,
  isSelfWhatsappSender,
  matchWhatsappContact,
  stripSelfWhatsappPrefix,
} from './whatsapp-context.ts';

const WA_INGEST_RATE_LIMIT_MAX = 30;
const WA_INGEST_RATE_LIMIT_WINDOW_MS = 60_000;
const WA_BATCH_TIMEOUT_MS = 50_000;

const WA_BATCH_SYSTEM_INSTRUCTION = [
  'You analyze batched Android WhatsApp notifications for JCG PM Command (15 residential construction sites across 4 engineers: Prabin R., Rojal, Basu, Milan).',
  'Each message carries `msgDate` (YYYY-MM-DD in Nepal Time), `from` ("PM_SELF" vs "EXTERNAL"), `role` ("Me (PM)", "CEO / Director", "Engineer", "Office / ERP", "Vendor / Supplier", "Client", "Other", or "Unassigned"), and `name`.',
  'You are given: (1) all pending messages to classify now, (2) stored earlier messages from today/yesterday for conversation context, (3) ALREADY_APPLIED_ACTIONS (last 48h), (4) YESTERDAY_SITE_LOGS, TODAY_SITE_LOGS, yesterday/today summaries, active sites, open blockers, and active curing timers.',
  'Return strictly JSON matching the provided schema: { "items": [ { id, siteName, priority, summary, watchOut, draftReply, actions } ], "dailyContext": { daySummary, watchOuts, nextDayPriorities } }.',
  'Include exactly one output item per PENDING input message ID (do NOT emit items for historical context rows).',
  'DATE ANCHORING CRITICAL RULE: Always anchor `castDate`, `dueDate`, and event dates to that specific message\'s `msgDate` unless the message text explicitly names a different calendar date (e.g. "tomorrow", "29 Dec"). NEVER assign yesterday\'s pour, delivery, or completed work to `ACTIVE_DATE`.',
  'For `PM_SELF` / `Me (PM)` messages: treat them as actions/decisions the PM ALREADY took — do NOT create duplicate to-dos for things already completed/approved; instead record what the PM did in `daySummary`, suggest marking related blockers/checks done if clear, and track any promise or pending reply in `watchOuts` and `nextDayPriorities`. Leave `draftReply` empty for `PM_SELF` messages.',
  'Use the FULL stored message history and prior day summary to resolve shorthand references (like "same site", "still waiting", "done now", "approved").',
  'Identify the most likely site from the snapshot (or "" if unclear). Use exact siteId, siteName, itemKey, and blockerId values from the snapshot. Do NOT emit legacy site-log actions (`toggle_site_check`, `set_site_focus`, or `append_site_note`) — daily site reporting lives in Jadan ERP, and PM Command tracks exceptions only; prefer `toggle_routine`, `update_daily_summary`, `create_blocker`, `resolve_blocker`, and `create_curing_timer`.',
  'Mark priority "High" for concrete pours/dhalan issues, safety risks, stop-work problems, urgent material shortages, or `CEO / Director` / `Client` escalations; "Low" for routine greetings/confirmations; "Normal" otherwise.',
  'Put concrete risks, delays, or follow-ups to verify inside `watchOut` (or "" if none). Keep each item `summary` concise (under 100 chars) and omit `draftReply` for Low/routine messages.',
  'STRICT NO-DUPLICATION RULE: Check `ALREADY_APPLIED_ACTIONS`, `YESTERDAY_SITE_LOGS`, `STORED_CONTEXT_MESSAGES` (`status: "Applied"`), `OPEN_BLOCKERS`, and `ACTIVE_TIMERS` — do NOT emit duplicate curing timers (same site & element within ±3 days), duplicate blockers, duplicate site notes, or checks already logged yesterday or already `Applied`.',
  'In `dailyContext`: synthesize stored messages from today (history + new batch, including what the PM said/did) plus yesterday carryover into concise bullets: `daySummary` (under 400 chars), `watchOuts` (under 300 chars), and `nextDayPriorities` (under 400 chars).',
].join('\n');

function createServiceSupabaseClient() {
  const supaCfg = getSupabaseServerConfig();
  const serviceKey = (process.env.SUPABASE_SERVICE_ROLE_KEY || '').trim();
  if (!supaCfg || !serviceKey) return null;
  return createClient(supaCfg.url, serviceKey, {
    auth: { persistSession: false, autoRefreshToken: false },
  });
}

function getLocalTodayISO(now = new Date()): string {
  const tz = (process.env.APP_TIMEZONE || 'Asia/Kathmandu').trim();
  try {
    return new Intl.DateTimeFormat('en-CA', {
      timeZone: tz,
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
    }).format(now);
  } catch {
    return now.toISOString().slice(0, 10);
  }
}

function shiftDateISO(dateISO: string, deltaDays: number): string {
  const [y, m, d] = dateISO.split('-').map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d + deltaDays));
  return dt.toISOString().slice(0, 10);
}

/**
 * MacroDroid notification ingest endpoint.
 * NEVER calls Gemini directly—only validates, deduplicates, and queues into
 * Supabase `whatsapp_inbox` so rapid WhatsApp bursts consume ZERO AI quota.
 */
export async function handleWhatsappIngestRequest(params: {
  headers: Record<string, string | string[] | undefined>;
  body: unknown;
  clientIp?: string;
}): Promise<AiHandlerResult> {
  const { headers, body, clientIp = 'unknown' } = params;
  const expectedSecret = (process.env.WHATSAPP_INGEST_SECRET || '').trim();
  if (!expectedSecret) {
    return {
      status: 503,
      headers: { 'Cache-Control': 'no-store' },
      body: {
        error:
          'WhatsApp ingest is not configured. Set WHATSAPP_INGEST_SECRET on the server.',
      },
    };
  }

  const suppliedSecret = getHeaderValue(headers, 'x-ingest-secret');
  if (!suppliedSecret || !timingSafeMatch(suppliedSecret, expectedSecret)) {
    return {
      status: 401,
      headers: { 'Cache-Control': 'no-store' },
      body: { error: 'Invalid ingest secret.' },
    };
  }

  const rate = checkRateLimit(
    `wa-ingest:${clientIp}`,
    Date.now(),
    WA_INGEST_RATE_LIMIT_MAX,
    WA_INGEST_RATE_LIMIT_WINDOW_MS
  );
  if (!rate.allowed) {
    return {
      status: 429,
      headers: {
        'Cache-Control': 'no-store',
        'Retry-After': String(rate.retryAfterSec),
      },
      body: {
        error: `Ingest rate limit exceeded. Retry in ${rate.retryAfterSec}s.`,
      },
    };
  }

  const { settings: appSettings } = await loadServerAppSettings();
  if (!appSettings.ingestEnabled) {
    return {
      status: 200,
      headers: { 'Cache-Control': 'no-store' },
      body: {
        queued: false,
        paused: true,
        reason: 'WhatsApp ingest is paused in Settings.',
      },
    };
  }

  const validation = validateWhatsappIngestPayload(body, Date.now(), {
    filterNoise: appSettings.filterNoiseEnabled,
  });
  if (!validation.ok) {
    if (validation.ignored) {
      return {
        status: 200,
        headers: { 'Cache-Control': 'no-store' },
        body: { queued: false, ignored: true, reason: validation.error },
      };
    }
    return {
      status: 400,
      headers: { 'Cache-Control': 'no-store' },
      body: { error: validation.error },
    };
  }

  const matchedContact = matchWhatsappContact(
    {
      sender: validation.data.sender,
      groupName: validation.data.groupName,
      messageText: validation.data.messageText,
    },
    appSettings.whatsappContacts
  );

  if (appSettings.onlyAllowedContacts && !matchedContact) {
    return {
      status: 200,
      headers: { 'Cache-Control': 'no-store' },
      body: {
        queued: false,
        ignored: true,
        reason: 'Ignored: contact is not in your WhatsApp Contacts & Roles list.',
      },
    };
  }

  const isSelf = validation.data.isSelf || matchedContact?.role === 'Me (PM)';
  if (isSelf && !appSettings.includeSelfMessages) {
    return {
      status: 200,
      headers: { 'Cache-Control': 'no-store' },
      body: {
        queued: false,
        skipped: true,
        reason: 'My WhatsApp (what I said) is turned off in Settings.',
      },
    };
  }

  const storedSender = isSelf
    ? formatSelfWhatsappSender(validation.data.sender).slice(0, 160)
    : validation.data.sender;

  const sb = createServiceSupabaseClient();
  if (!sb) {
    return {
      status: 503,
      headers: { 'Cache-Control': 'no-store' },
      body: {
        error:
          'Database queue is not configured on the server. Set SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY.',
      },
    };
  }

  const thirtySixHoursAgoISO = new Date(Date.now() - 36 * 60 * 60_000).toISOString();
  const recentRes = await sb
    .from('whatsapp_inbox')
    .select('sender, group_name, message_text, received_at')
    .neq('dedupe_key', SETTINGS_DEDUPE_KEY)
    .neq('dedupe_key', WA_SUMMARY_DRAFT_DEDUPE_KEY)
    .gte('received_at', thirtySixHoursAgoISO)
    .in('status', ['Pending', 'Processed', 'Applied'])
    .order('received_at', { ascending: false })
    .limit(60);

  const recentRows =
    !recentRes.error && Array.isArray(recentRes.data)
      ? (recentRes.data as {
          sender: string;
          group_name: string;
          message_text: string;
          received_at: string;
        }[])
      : [];

  if (
    recentRows.length > 0 &&
    isRecentDuplicateWhatsappMessage(
      {
        sender: storedSender,
        groupName: validation.data.groupName,
        messageText: validation.data.messageText,
      },
      recentRows,
      15 * 60_000
    )
  ) {
    return {
      status: 200,
      headers: { 'Cache-Control': 'no-store' },
      body: {
        queued: false,
        duplicate: true,
        id: null,
        note: 'Duplicate or already-covered notification inside 15-min window.',
      },
    };
  }

  const { keptText, strippedCount } = extractNewWhatsappLines(
    validation.data.messageText,
    recentRows,
    storedSender,
    validation.data.groupName,
    36 * 60 * 60_000
  );

  if (!keptText) {
    return {
      status: 200,
      headers: { 'Cache-Control': 'no-store' },
      body: {
        queued: false,
        duplicate: true,
        id: null,
        note: 'All lines were already received recently or WhatsApp placeholder noise.',
      },
    };
  }

  const receivedAtMs = Date.parse(validation.data.receivedAt) || Date.now();
  const finalDedupeKey =
    keptText === validation.data.messageText
      ? validation.data.dedupeKey
      : computeWhatsappDedupeKey(
          validation.data.sender,
          validation.data.groupName,
          keptText,
          receivedAtMs
        );

  const { data, error } = await sb
    .from('whatsapp_inbox')
    .upsert(
      {
        dedupe_key: finalDedupeKey,
        sender: storedSender,
        group_name: validation.data.groupName,
        message_text: keptText,
        received_at: validation.data.receivedAt,
        status: 'Pending',
      },
      { onConflict: 'dedupe_key', ignoreDuplicates: true }
    )
    .select('id');

  if (error) {
    return {
      status: 502,
      headers: { 'Cache-Control': 'no-store' },
      body: { error: 'Failed to queue notification in database.' },
    };
  }

  const inserted = Array.isArray(data) && data.length > 0;
  return {
    status: inserted ? 202 : 200,
    headers: { 'Cache-Control': 'no-store' },
    body: {
      queued: inserted,
      duplicate: !inserted,
      strippedLines: strippedCount,
      id: inserted ? (data[0] as { id: string }).id : null,
      note: 'Queued for scheduled cost-efficient batch analysis.',
    },
  };
}

/**
 * Scheduled / manual batched WhatsApp inbox processor.
 * Enforces a durable minimum cooldown interval across all callers and sends
 * up to 15 pending notifications in ONE single Gemini Flash Lite call.
 */
export async function handleWhatsappProcessRequest(params: {
  headers: Record<string, string | string[] | undefined>;
  clientIp?: string;
}): Promise<AiHandlerResult> {
  const { headers, clientIp = 'unknown' } = params;

  // Authorize via Vercel Cron CRON_SECRET, ingest secret, or verified Supabase user session
  const authHeader = getHeaderValue(headers, 'authorization');
  const cronSecret = (process.env.CRON_SECRET || '').trim();
  const ingestSecret = (process.env.WHATSAPP_INGEST_SECRET || '').trim();
  const suppliedIngest = getHeaderValue(headers, 'x-ingest-secret');

  let authorized = false;
  if (cronSecret && authHeader.toLowerCase().startsWith('bearer ')) {
    const token = authHeader.slice(7).trim();
    if (token && timingSafeMatch(token, cronSecret)) {
      authorized = true;
    }
  }
  if (!authorized && ingestSecret && suppliedIngest && timingSafeMatch(suppliedIngest, ingestSecret)) {
    authorized = true;
  }
  if (!authorized) {
    const caller = await verifyAiCaller(headers, clientIp);
    if (!caller.ok) {
      return {
        status: caller.status ?? 401,
        headers: { 'Cache-Control': 'no-store' },
        body: { error: caller.error ?? 'Authentication required.' },
      };
    }
  }

  const apiKeys = parseGeminiApiKeys();
  if (apiKeys.length === 0) {
    return {
      status: 503,
      headers: { 'Cache-Control': 'no-store' },
      body: {
        error: 'GEMINI_API_KEY is not configured on the server.',
      },
    };
  }

  const sb = createServiceSupabaseClient();
  if (!sb) {
    return {
      status: 503,
      headers: { 'Cache-Control': 'no-store' },
      body: {
        error:
          'Database queue is not configured on the server. Set SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY.',
      },
    };
  }

  // 1. Load settings + oldest pending messages in parallel on one shared Supabase client.
  // Empty queues return 200 immediately without hitting cooldown errors.
  const [{ settings: appSettings }, pendingRes] = await Promise.all([
    loadServerAppSettings(sb),
    sb
      .from('whatsapp_inbox')
      .select('id, sender, group_name, message_text, received_at, attempts')
      .eq('status', 'Pending')
      .lt('attempts', WA_MAX_ATTEMPTS)
      .order('received_at', { ascending: true })
      .limit(60),
  ]);
  const intervalMinutes = appSettings.batchIntervalMinutes;
  const model = resolveCostEfficientModel(appSettings.model || process.env.AI_MODEL);

  if (pendingRes.error) {
    return {
      status: 502,
      headers: { 'Cache-Control': 'no-store' },
      body: { error: 'Unable to read pending WhatsApp messages.' },
    };
  }

  const allPendingRows = (pendingRes.data ?? []) as PendingWhatsappRow[];
  const eligiblePendingRows = allPendingRows.filter((r) => {
    const contact = matchWhatsappContact(
      { sender: r.sender, groupName: r.group_name, messageText: r.message_text },
      appSettings.whatsappContacts
    );
    if (appSettings.onlyAllowedContacts && !contact) return false;
    const isSelfRow = isSelfWhatsappSender(r.sender) || contact?.role === 'Me (PM)';
    if (isSelfRow && !appSettings.includeSelfMessages) return false;
    return true;
  });
  if (eligiblePendingRows.length === 0) {
    return {
      status: 200,
      headers: { 'Cache-Control': 'no-store' },
      body: {
        skipped: true,
        reason: 'No pending WhatsApp messages to process.',
        processed: 0,
        remainingPending: 0,
        intervalMinutes,
        model,
      },
    };
  }

  // Pick a fast, timeout-safe chunk (<=10 on Flash Lite, <=6 on Helium, <=3 on retries)
  const pendingRows = selectNextBatchRows(eligiblePendingRows, appSettings.maxBatchSize, model);
  const remainingPending = Math.max(0, eligiblePendingRows.length - pendingRows.length);

  // 2. Check durable cooldown interval (when enabled in Settings).
  // Return 200 (not 429) with `cooldownActive: true` so external schedulers like
  // cron-job.org don't treat normal cooldown protection as a failed cron job.
  if (appSettings.cooldownEnabled) {
    const latestRes = await sb
      .from('whatsapp_inbox')
      .select('processed_at')
      .not('processed_at', 'is', null)
      .order('processed_at', { ascending: false })
      .limit(1);

    if (latestRes.error) {
      return {
        status: 502,
        headers: { 'Cache-Control': 'no-store' },
        body: { error: 'Unable to check batch cooldown status.' },
      };
    }

    const lastProcessedAt =
      Array.isArray(latestRes.data) && latestRes.data[0]
        ? ((latestRes.data[0] as { processed_at?: string | null }).processed_at ?? null)
        : null;

    const cooldown = evaluateBatchCooldown(lastProcessedAt, intervalMinutes);
    if (!cooldown.allowed) {
      return {
        status: 200,
        headers: {
          'Cache-Control': 'no-store',
          'Retry-After': String(cooldown.waitSeconds),
        },
        body: {
          skipped: true,
          cooldownActive: true,
          reason: 'Cooldown active to preserve Gemini rate limits.',
          processed: 0,
          intervalMinutes,
          waitSeconds: cooldown.waitSeconds,
          nextEligibleAt: cooldown.nextEligibleAt,
          model,
        },
      };
    }
  }

  // 3. Build FULL stored day context (sites + open blockers + curing timers +
  // today/yesterday daily summaries + site logs + 48h applied actions + stored messages)
  const tz = (process.env.APP_TIMEZONE || 'Asia/Kathmandu').trim();
  const todayISO = getLocalTodayISO();
  const yesterdayISO = shiftDateISO(todayISO, -1);
  const historySinceISO = new Date(Date.now() - 48 * 60 * 60 * 1000).toISOString();

  const [
    sitesRes,
    blockersRes,
    timersRes,
    summariesRes,
    historyRes,
    routineTodayRes,
    siteLogsRecentRes,
  ] = await Promise.all([
    sb.from('sites').select('id, name, engineer_name').eq('is_active', true).limit(20),
    sb
      .from('blockers')
      .select('id, site_id, category, title, assigned_to, due_date, status')
      .in('status', ['Open', 'In Progress'])
      .limit(30),
    sb
      .from('site_curing_timers')
      .select('id, site_id, element_type, element_label, cast_or_start_date, deshutter_days, curing_days')
      .eq('completed', false)
      .limit(30),
    sb
      .from('pm_daily_summaries')
      .select('log_date, general_log, ceo_simon_sync_notes, tomorrow_priorities')
      .in('log_date', [yesterdayISO, todayISO]),
    appSettings.useFullContextEnabled
      ? sb
          .from('whatsapp_inbox')
          .select('id, sender, group_name, message_text, received_at, status, ai_site_name, ai_summary, ai_actions_json')
          .neq('dedupe_key', SETTINGS_DEDUPE_KEY)
          .neq('dedupe_key', WA_SUMMARY_DRAFT_DEDUPE_KEY)
          .gte('received_at', historySinceISO)
          .in('status', ['Processed', 'Applied', 'Pending'])
          .order('received_at', { ascending: false })
          .limit(50)
      : Promise.resolve({ data: [], error: null }),
    sb
      .from('daily_routine_checks')
      .select('item_key, completed')
      .eq('log_date', todayISO)
      .limit(25),
    sb
      .from('pm_site_logs')
      .select('log_date, site_id, focus_tag, morning_ok, tech_drawing_ok, client_updated, erp_dsr_ok, bill_stock_ok, tomorrow_ordered, pm_log_note, audit_or_transfer_note')
      .in('log_date', [todayISO, yesterdayISO])
      .limit(40),
  ]);

  const sitesList = (sitesRes.data ?? []) as {
    id: string;
    name: string;
    engineer_name: string;
  }[];
  const siteMap = new Map(sitesList.map((s) => [s.id, s]));

  const routineDoneMap = new Map(
    ((routineTodayRes.data ?? []) as { item_key: string; completed: boolean }[]).map(
      (r) => [r.item_key, Boolean(r.completed)]
    )
  );
  type SiteLogContextRow = {
    log_date: string;
    site_id: string;
    focus_tag: AiWorkspaceSnapshot['sites'][number]['focusTag'];
    morning_ok: boolean;
    tech_drawing_ok: boolean;
    client_updated: boolean;
    erp_dsr_ok: boolean;
    bill_stock_ok: boolean;
    tomorrow_ordered: boolean;
    pm_log_note: string | null;
    audit_or_transfer_note: string | null;
  };
  const recentSiteLogs = (siteLogsRecentRes.data ?? []) as SiteLogContextRow[];
  const siteLogTodayMap = new Map(
    recentSiteLogs.filter((l) => l.log_date === todayISO).map((l) => [l.site_id, l])
  );
  const yesterdaySiteLogsCompact = recentSiteLogs
    .filter(
      (l) =>
        l.log_date === yesterdayISO &&
        (Boolean(l.pm_log_note?.trim()) ||
          Boolean(l.audit_or_transfer_note?.trim()) ||
          l.focus_tag !== 'Normal')
    )
    .map((l) => ({
      site: siteMap.get(l.site_id)?.name ?? l.site_id,
      focus: l.focus_tag,
      pmNote: (l.pm_log_note ?? '').slice(0, 180),
      auditNote: (l.audit_or_transfer_note ?? '').slice(0, 140),
    }));

  const summaryRows = (summariesRes.data ?? []) as {
    log_date: string;
    general_log: string | null;
    ceo_simon_sync_notes: string | null;
    tomorrow_priorities: string | null;
  }[];
  const todaySummaryRow = summaryRows.find((r) => r.log_date === todayISO);
  const yesterdaySummaryRow = summaryRows.find((r) => r.log_date === yesterdayISO);

  const pendingIdSet = new Set(pendingRows.map((r) => r.id));
  const priorHistoryRows = (
    (historyRes.data ?? []) as {
      id: string;
      sender: string;
      group_name: string;
      message_text: string;
      received_at: string;
      status: string;
      ai_site_name: string;
      ai_summary: string;
      ai_actions_json?: unknown;
    }[]
  )
    .filter((r) => {
      if (pendingIdSet.has(r.id)) return false;
      const contact = matchWhatsappContact(
        { sender: r.sender, groupName: r.group_name, messageText: r.message_text },
        appSettings.whatsappContacts
      );
      if (appSettings.onlyAllowedContacts && !contact) return false;
      const isSelfRow = isSelfWhatsappSender(r.sender) || contact?.role === 'Me (PM)';
      if (isSelfRow && !appSettings.includeSelfMessages) return false;
      return true;
    })
    .slice(0, WA_FAST_CONTEXT_HISTORY)
    .reverse();

  const appliedActionsMemory = priorHistoryRows
    .filter(
      (r) =>
        r.status === 'Applied' &&
        Array.isArray(r.ai_actions_json) &&
        r.ai_actions_json.length > 0
    )
    .slice(-20)
    .map((r) => ({
      date: formatDateInTimeZone(r.received_at, tz) || todayISO,
      site: r.ai_site_name,
      summary: (r.ai_summary || '').slice(0, 100),
      actions: (r.ai_actions_json as Record<string, unknown>[]).slice(0, 4).map((a) => ({
        type: a.type,
        site: a.siteName,
        label: a.label,
        detail: typeof a.detail === 'string' ? a.detail.slice(0, 90) : '',
        ...(typeof a.castDate === 'string' ? { castDate: a.castDate } : {}),
      })),
    }));

  const blockerRecords = (blockersRes.data ?? []) as {
    id: string;
    site_id: string;
    category: string;
    title: string;
    assigned_to: string;
    due_date: string | null;
    status: string;
  }[];

  const activeTimerRecords = (timersRes.data ?? []) as {
    id: string;
    site_id: string;
    element_type: string;
    element_label: string;
    cast_or_start_date: string;
    deshutter_days: number;
    curing_days: number;
  }[];

  const snapshot: AiWorkspaceSnapshot = {
    logDate: todayISO,
    routineItems: ROUTINE_BLOCKS.flatMap((b) =>
      b.items.map((item) => ({
        key: item.key,
        blockName: b.blockName,
        time: b.time,
        title: item.title.slice(0, 80),
        completed: routineDoneMap.get(item.key) ?? false,
      }))
    ),
    sites: sitesList.map((s) => {
      const todaySiteLog = siteLogTodayMap.get(s.id);
      return {
        id: s.id,
        name: s.name,
        engineer: s.engineer_name,
        focusTag: todaySiteLog?.focus_tag ?? 'Normal',
        checks: {
          morning_ok: todaySiteLog?.morning_ok ?? false,
          tech_drawing_ok: todaySiteLog?.tech_drawing_ok ?? false,
          client_updated: todaySiteLog?.client_updated ?? false,
          erp_dsr_ok: todaySiteLog?.erp_dsr_ok ?? false,
          bill_stock_ok: todaySiteLog?.bill_stock_ok ?? false,
          tomorrow_ordered: todaySiteLog?.tomorrow_ordered ?? false,
        },
      };
    }),
    dailySummary: {
      generalLog: (todaySummaryRow?.general_log ?? '').slice(0, 800),
      ceoSimonNotes: (todaySummaryRow?.ceo_simon_sync_notes ?? '').slice(0, 400),
      tomorrowPriorities: (todaySummaryRow?.tomorrow_priorities ?? '').slice(0, 800),
    },
    openBlockers: blockerRecords.map((b) => ({
      id: b.id,
      siteId: b.site_id,
      siteName: siteMap.get(b.site_id)?.name ?? 'Unknown Site',
      category: b.category as AiWorkspaceSnapshot['openBlockers'][number]['category'],
      title: b.title.slice(0, 100),
      assignedTo: (b.assigned_to || '').slice(0, 40),
      dueDate: b.due_date,
      status: b.status,
    })),
    activeTimers: activeTimerRecords.map((t) => ({
      id: t.id,
      siteName: siteMap.get(t.site_id)?.name ?? 'Unknown Site',
      elementType: t.element_type as AiWorkspaceSnapshot['activeTimers'][number]['elementType'],
      elementLabel: (t.element_label || '').slice(0, 60),
      castDate: t.cast_or_start_date,
      deshutterDays: t.deshutter_days,
      curingDays: t.curing_days,
    })),
  };

  const pendingMsgDateMap = new Map<string, string>();
  const batchPayload = pendingRows.map((row) => {
    const contact = matchWhatsappContact(
      { sender: row.sender, groupName: row.group_name, messageText: row.message_text },
      appSettings.whatsappContacts
    );
    const isSelfRow = isSelfWhatsappSender(row.sender) || contact?.role === 'Me (PM)';
    const msgDate = formatDateInTimeZone(row.received_at, tz) || todayISO;
    pendingMsgDateMap.set(row.id, msgDate);
    return {
      id: row.id,
      msgDate,
      from: isSelfRow ? 'PM_SELF' : 'EXTERNAL',
      role: contact?.role ?? (isSelfRow ? 'Me (PM)' : 'Unassigned'),
      name: contact?.displayName || stripSelfWhatsappPrefix(row.sender),
      group: row.group_name,
      receivedAt: row.received_at,
      text: row.message_text.slice(0, 600),
    };
  });

  const contextHistoryPayload = priorHistoryRows.map((r) => {
    const contact = matchWhatsappContact(
      { sender: r.sender, groupName: r.group_name, messageText: r.message_text },
      appSettings.whatsappContacts
    );
    const isSelfRow = isSelfWhatsappSender(r.sender) || contact?.role === 'Me (PM)';
    return {
      msgDate: formatDateInTimeZone(r.received_at, tz) || todayISO,
      time: r.received_at,
      from: isSelfRow ? 'PM_SELF' : 'EXTERNAL',
      role: contact?.role ?? (isSelfRow ? 'Me (PM)' : 'Unassigned'),
      name: contact?.displayName || stripSelfWhatsappPrefix(r.sender),
      group: r.group_name,
      site: r.ai_site_name,
      status: r.status,
      summary: (r.ai_summary || '').slice(0, 120),
      text: r.message_text.slice(0, 180),
    };
  });

  const skills = selectRelevantSkills(
    batchPayload.map((b) => `${b.group} ${b.text}`).join('\n'),
    3
  );

  const batchTimeoutMs = Math.min(AI_SERVER_TIMEOUT_MS, WA_BATCH_TIMEOUT_MS);
  const batchDeadline = Date.now() + batchTimeoutMs;
  const keyState = await getWorkingAiKeyStateFromDb(sb, apiKeys.length);

  // Phase 3 Hybrid RAG: pull relevant multi-week matches not already in 36h stored history
  const excludeIds = new Set<string>([
    ...pendingRows.map((r) => r.id),
    ...priorHistoryRows.map((r) => r.id),
  ]);
  const ragQueryText = batchPayload
    .map((b) => `${b.name} ${b.group} ${b.text}`)
    .join(' ')
    .slice(0, 380);
  const ragRes = await retrieveRelevantPmContext({
    sb,
    queryText: ragQueryText,
    matchCount: 5,
    excludeSourceIds: excludeIds,
    failover: {
      keys: apiKeys,
      dbActiveIndex: keyState.activeIndex,
      dbCooldowns: keyState.cooldowns,
      deadlineMs: Math.min(batchDeadline - 14_000, Date.now() + 4_000),
      maxAttempts: Math.min(2, apiKeys.length),
      trackCooldowns: false,
    },
  }).catch(() => ({ hits: [], schemaReady: false, usedVector: false }));
  const ragBlock = formatRagHitsForPrompt(ragRes.hits, 1200);

  const promptInput = [
    `ACTIVE_DATE: ${todayISO} (Timezone: ${tz})`,
    `SITES: ${JSON.stringify(snapshot.sites.map((s) => ({ id: s.id, name: s.name, engineer: s.engineer, focus: s.focusTag, checks: s.checks })))}`,
    `ROUTINE_KEYS: ${JSON.stringify(snapshot.routineItems.map((r) => ({ key: r.key, title: r.title, done: r.completed })))}`,
    `OPEN_BLOCKERS: ${JSON.stringify(snapshot.openBlockers.map((b) => ({ id: b.id, site: b.siteName, title: b.title })))}`,
    `ACTIVE_TIMERS: ${JSON.stringify(snapshot.activeTimers.map((t) => ({ site: t.siteName, label: t.elementLabel, castDate: t.castDate })))}`,
    ...(skills.promptBlock ? [`ACTIVE_CONSTRUCTION_SKILLS:\n${skills.promptBlock}`] : []),
    ...(ragBlock ? [`HISTORICAL_RAG_CONTEXT:\n${ragBlock}`] : []),
    ...(yesterdaySiteLogsCompact.length > 0
      ? [`YESTERDAY_SITE_LOGS (${yesterdayISO}): ${JSON.stringify(yesterdaySiteLogsCompact)}`]
      : []),
    ...(appliedActionsMemory.length > 0
      ? [`ALREADY_APPLIED_ACTIONS (last 48h): ${JSON.stringify(appliedActionsMemory)}`]
      : []),
    `YESTERDAY_CARRYOVER (${yesterdayISO}): ${JSON.stringify({
      generalLog: (yesterdaySummaryRow?.general_log ?? '').slice(0, 500),
      tomorrowPriorities: (yesterdaySummaryRow?.tomorrow_priorities ?? '').slice(0, 500),
    })}`,
    `STORED_CONTEXT_MESSAGES (${contextHistoryPayload.length}):\n${JSON.stringify(contextHistoryPayload)}`,
    `PENDING_MESSAGES_TO_ANALYZE (${batchPayload.length}):\n${JSON.stringify(batchPayload)}`,
  ].join('\n\n');

  const nowISO = new Date().toISOString();

  const remainingBatchMs = Math.max(
    MIN_RETRY_BUDGET_MS + 1_000,
    batchDeadline - Date.now()
  );

  try {
    const {
      result: interaction,
      ai: winningAi,
      slotIndex: winningSlotIndex,
      modelUsed,
      primaryModel,
      fallbackUsed,
    } = await executeWithModelFallback({
      primaryModel: model,
      keys: apiKeys,
      dbActiveIndex: keyState.activeIndex,
      dbCooldowns: keyState.cooldowns,
      onWorkingIndexChange: (newIdx, cooldowns) =>
        persistWorkingAiKeyIndexNonBlocking(sb, newIdx, apiKeys.length, cooldowns),
      onCooldownChange: (cooldowns, curIdx) =>
        persistWorkingAiKeyIndexNonBlocking(sb, curIdx, apiKeys.length, cooldowns),
      totalTimeoutMs: remainingBatchMs,
      label: 'whatsapp-batch',
      run: (ai, signal, meta) => {
        const generationConfig = getGenerationConfigForModel(meta.model);
        return ai.interactions.create(
          {
            model: meta.model,
            input: promptInput,
            system_instruction: WA_BATCH_SYSTEM_INSTRUCTION,
            ...(generationConfig ? { generation_config: generationConfig } : {}),
            response_format: {
              type: 'text',
              mime_type: 'application/json',
              schema: WA_BATCH_RESPONSE_SCHEMA as unknown as Record<string, unknown>,
            },
            store: false,
          },
          buildGeminiInteractionRequestOptions(signal, meta.attemptTimeoutMs)
        );
      },
    });

    const rawText = interaction.output_text?.trim();
    if (!rawText) {
      throw new Error('Empty batch response from Gemini.');
    }
    const parsed = JSON.parse(rawText);
    const sanitized = sanitizeWhatsappBatchResults(parsed, pendingRows, snapshot);

    // Post-Gemini cross-day dedupe: strip duplicate curing timers (±3 days),
    // duplicate blockers, and notes already logged in today/yesterday pm_site_logs.
    const seenTimers = activeTimerRecords.map((t) => ({
      site_id: t.site_id,
      element_type: t.element_type,
      element_label: t.element_label,
      cast_or_start_date: t.cast_or_start_date,
      completed: false,
    }));
    const seenBlockers = blockerRecords.map((b) => ({
      site_id: b.site_id,
      title: b.title,
      status: b.status,
    }));

    for (const res of sanitized) {
      const msgDate = pendingMsgDateMap.get(res.id) || todayISO;
      const filteredActions: AiChatAction[] = [];

      for (const act of res.actions) {
        if (
          act.type === 'create_curing_timer' &&
          act.siteId &&
          act.elementType &&
          act.elementLabel
        ) {
          const castDate = act.castDate || msgDate;
          if (
            isDuplicateCuringTimerAction(
              {
                siteId: act.siteId,
                elementType: act.elementType,
                elementLabel: act.elementLabel,
                castDate,
              },
              seenTimers
            )
          ) {
            continue;
          }
          seenTimers.push({
            site_id: act.siteId,
            element_type: act.elementType,
            element_label: act.elementLabel,
            cast_or_start_date: castDate,
            completed: false,
          });
          filteredActions.push(act);
          continue;
        }

        if (act.type === 'create_blocker' && act.siteId && act.title) {
          if (
            isDuplicateBlockerAction(
              { siteId: act.siteId, title: act.title },
              seenBlockers
            )
          ) {
            continue;
          }
          seenBlockers.push({
            site_id: act.siteId,
            title: act.title,
            status: 'Open',
          });
          filteredActions.push(act);
          continue;
        }

        if (
          act.type === 'toggle_site_check' ||
          act.type === 'set_site_focus' ||
          act.type === 'append_site_note'
        ) {
          continue;
        }

        filteredActions.push(act);
      }

      res.actions = filteredActions;
    }

    const dailyContext = sanitizeWhatsappDailyContext(parsed);
    const resultMap = new Map(sanitized.map((r) => [r.id, r]));

    let archivedInfoCount = 0;
    let actionableCount = 0;

    await Promise.all(
      pendingRows.map((row) => {
        const res = resultMap.get(row.id);
        const autoArchive =
          appSettings.autoArchiveInfoOnly &&
          (!res || shouldAutoArchiveProcessedItem(res));
        if (autoArchive) archivedInfoCount++;
        else actionableCount++;

        return sb
          .from('whatsapp_inbox')
          .update({
            status: autoArchive ? 'Applied' : 'Processed',
            ai_site_id: res?.siteId ?? null,
            ai_site_name: res?.siteName ?? '',
            ai_priority: res?.priority ?? 'Normal',
            ai_summary: res?.summary ?? 'Reviewed (no specific action extracted).',
            ai_watchout: res?.watchOut ?? '',
            ai_draft_reply: res?.draftReply ?? '',
            ai_actions_json: res?.actions ?? [],
            attempts: row.attempts + 1,
            last_error: '',
            processed_at: nowISO,
          })
          .eq('id', row.id);
      })
    );

    // Draft-only daily context: never auto-write pm_daily_summaries.
    // Save a reviewable draft in whatsapp_inbox so the PM explicitly taps Accept or Dismiss.
    let dailyContextDraft: WhatsappDailySummaryDraft | null = null;
    let dailyContextDraftSaved = false;
    if (dailyContext && appSettings.autoDailySummaryEnabled) {
      const generalBlockParts = [
        dailyContext.daySummary ? `Today Recap:\n${dailyContext.daySummary}` : '',
        dailyContext.watchOuts ? `Watch Outs:\n${dailyContext.watchOuts}` : '',
      ].filter(Boolean);
      const tomorrowBlockParts = [
        dailyContext.nextDayPriorities
          ? `Next-Day Priorities (from WhatsApp context):\n${dailyContext.nextDayPriorities}`
          : '',
        dailyContext.watchOuts ? `Risks to Watch:\n${dailyContext.watchOuts}` : '',
      ].filter(Boolean);
      const generalBlock = generalBlockParts.join('\n\n');
      const tomorrowBlock = tomorrowBlockParts.join('\n\n');

      if (generalBlock || tomorrowBlock) {
        dailyContextDraft = {
          logDate: todayISO,
          daySummary: dailyContext.daySummary,
          watchOuts: dailyContext.watchOuts,
          nextDayPriorities: dailyContext.nextDayPriorities,
          generalBlock,
          tomorrowBlock,
          generatedAt: nowISO,
          modelUsed,
        };
        const { error: draftErr } = await sb.from('whatsapp_inbox').upsert(
          {
            dedupe_key: WA_SUMMARY_DRAFT_DEDUPE_KEY,
            sender: 'system',
            group_name: 'summary_draft',
            message_text: `WhatsApp Daily Brief Draft (${todayISO})`,
            status: 'Dismissed',
            ai_actions_json: dailyContextDraft,
            processed_at: nowISO,
          },
          { onConflict: 'dedupe_key' }
        );
        dailyContextDraftSaved = !draftErr;
      }
    }

    // Index processed messages (+ updated daily summary) into Phase 3 RAG table (non-fatal)
    let ragIndexedCount = 0;
    let ragSchemaReady = ragRes.schemaReady;
    try {
      const ragChunks: RagChunkInput[] = pendingRows.map((row) => {
        const res = resultMap.get(row.id);
        return {
          sourceType: 'whatsapp',
          sourceId: row.id,
          siteId: res?.siteId ?? null,
          logDate: formatDateInTimeZone(row.received_at, tz) || todayISO,
          content: buildWhatsappChunkContent({
            receivedAt: row.received_at,
            siteName: res?.siteName,
            sender: stripSelfWhatsappPrefix(row.sender),
            groupName: row.group_name,
            messageText: row.message_text,
            aiSummary: res?.summary,
            aiWatchout: res?.watchOut,
          }),
        };
      });
      if (dailyContext && (dailyContext.daySummary || dailyContext.nextDayPriorities)) {
        ragChunks.push({
          sourceType: 'daily_summary',
          sourceId: todayISO,
          siteId: null,
          logDate: todayISO,
          content: buildDailySummaryChunkContent({
            logDate: todayISO,
            generalLog: dailyContext.daySummary,
            watchOuts: dailyContext.watchOuts,
            tomorrowPriorities: dailyContext.nextDayPriorities,
          } as Parameters<typeof buildDailySummaryChunkContent>[0]),
        });
      }
      const ragUpsert = await upsertKnowledgeChunks({
        sb,
        ai: winningAi,
        chunks: ragChunks,
        failover: {
          keys: apiKeys,
          dbActiveIndex: winningSlotIndex,
          dbCooldowns: keyState.cooldowns,
          deadlineMs: batchDeadline,
          onWorkingIndexChange: (newIdx, cooldowns) =>
            persistWorkingAiKeyIndexNonBlocking(sb, newIdx, apiKeys.length, cooldowns),
          onCooldownChange: (cooldowns, curIdx) =>
            persistWorkingAiKeyIndexNonBlocking(sb, curIdx, apiKeys.length, cooldowns),
        },
      });
      ragIndexedCount = ragUpsert.upserted;
      ragSchemaReady = ragUpsert.schemaReady;
    } catch {
      // Non-fatal: batch processing already succeeded
    }

    return {
      status: 200,
      headers: { 'Cache-Control': 'no-store' },
      body: {
        processed: pendingRows.length,
        archivedInfoCount,
        actionableCount,
        skillsUsed: skills.skillIds,
        ragHitsUsed: ragRes.hits.length,
        ragIndexedCount,
        ragSchemaReady,
        remainingPending,
        contextMessagesRead: contextHistoryPayload.length,
        dailyContextUpdated: false,
        dailyContextDraftSaved,
        dailyContextDraft,
        dailyContext,
        model: modelUsed,
        modelUsed,
        primaryModel,
        fallbackUsed,
        intervalMinutes,
        nextEligibleAt: new Date(Date.now() + intervalMinutes * 60_000).toISOString(),
      },
    };
  } catch (err) {
    const isPoolError = err instanceof GeminiKeyPoolExhaustedError;
    const isTimeout = isPoolError
      ? err.allTimedOut
      : err instanceof Error && err.name === 'AbortError';
    const detailMsg = isPoolError
      ? err.message
      : isTimeout
        ? 'Batch timed out; next run will automatically retry a smaller chunk (up to 3 messages).'
        : err instanceof Error
          ? redactPotentialApiKeys(err.message).slice(0, 220)
          : 'Batch AI request failed.';

    await Promise.all(
      pendingRows.map((row) => {
        const nextAttempts = row.attempts + 1;
        return sb
          .from('whatsapp_inbox')
          .update({
            status: nextAttempts >= WA_MAX_ATTEMPTS ? 'Failed' : 'Pending',
            attempts: nextAttempts,
            last_error: detailMsg.slice(0, 240),
          })
          .eq('id', row.id);
      })
    );

    const status = isPoolError ? err.status : isTimeout ? 504 : 502;
    return {
      status,
      headers: { 'Cache-Control': 'no-store' },
      body: {
        error: isPoolError
          ? `${err.message} Pending messages remain queued.`
          : isTimeout
            ? 'Batch timed out after 50s; pending messages remain queued and will retry in a smaller chunk.'
            : 'Batch processing failed; pending messages remain queued for the next interval.',
        ...(isPoolError ? { slotErrors: err.slotErrors } : {}),
        processed: 0,
        remainingPending: eligiblePendingRows.length,
        model,
      },
    };
  }
}
