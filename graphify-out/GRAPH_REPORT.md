# Graph Report - PM-Guide  (2027-01-02)

## Corpus Check
- cluster-only mode — file stats not available

## Summary
- 946 nodes · 2515 edges · 45 communities (34 shown, 11 thin omitted)
- Extraction: 100% EXTRACTED · 0% INFERRED · 0% AMBIGUOUS · INFERRED: 2 edges (avg confidence: 0.85)
- Token cost: 0 input · 0 output

## Graph Freshness
- Built from commit: `ac17945b`
- Run `git rev-parse HEAD` and compare to check if the graph is stale.
- Run `graphify update .` after code changes (no API cost).

## Community Hubs (Navigation)
- erp-server.ts
- WhatsappInboxPanel.tsx
- App.tsx
- ai-actions.ts
- gemini-keys.ts
- jadan-erp.ts
- server.ts
- whatsapp-batch.ts
- rag-server.ts
- ai-server.ts
- domain-utils.ts
- buildCompactErpDigest
- steps
- ErpInsightsTab
- package.json
- erp-rag.ts
- database.ts
- whatsapp-server.ts
- gemini-keys.test.ts
- jcg-standards.ts
- functions
- compilerOptions
- ai-key-diagnostics.ts
- handleWhatsappIngestRequest
- SitesTab.tsx
- manifest.json
- lucide-react
- fetchJadanErpRawPayloads
- SopTimersTab.tsx
- ai-actions.test.ts
- extractFlexibleLineItems
- dependencies
- vite.config.ts
- scripts
- main.tsx
- LongPressCheckButton
- extractTokensFromRaw
- handleClearResolvedBlockers
- handleDeleteBlocker
- handleDeleteCuringTimer
- handleDeleteHoldPoint
- handleDeleteSiteLog
- handleSaveHoldPoint
- handleSaveMilestone
- GeminiKeyPoolExhaustedError

## God Nodes (most connected - your core abstractions)
1. `buildCompactErpDigest()` - 40 edges
2. `handleWhatsappProcessRequest()` - 39 edges
3. `App()` - 37 edges
4. `handleErpSyncRequest()` - 36 edges
5. `handleErpFinalizeDispatch()` - 29 edges
6. `ErpInsightsTab()` - 26 edges
7. `extractClientIp()` - 26 edges
8. `handleAiChatRequest()` - 25 edges
9. `WhatsappInboxPanel()` - 25 edges
10. `Site` - 21 edges

## Surprising Connections (you probably didn't know these)
- `handler()` --calls--> `handleErpSyncRequest()`  [EXTRACTED]
  api/erp/sync.ts → src/lib/erp-server.ts
- `erpSyncHandler()` --calls--> `handleErpSyncRequest()`  [EXTRACTED]
  server.ts → src/lib/erp-server.ts
- `handler()` --calls--> `handleAiStatusRequest()`  [EXTRACTED]
  api/ai/status.ts → src/lib/ai-server.ts
- `handler()` --calls--> `handleAiChatRequest()`  [EXTRACTED]
  api/ai/chat.ts → src/lib/ai-server.ts
- `startServer()` --calls--> `handleAiChatRequest()`  [EXTRACTED]
  server.ts → src/lib/ai-server.ts

## Import Cycles
- 2-file cycle: `src/lib/ai-server.ts -> src/lib/rag-server.ts -> src/lib/ai-server.ts`

## Communities (45 total, 11 thin omitted)

### Community 0 - "erp-server.ts"
Cohesion: 0.06
Nodes (76): lucide-react, react, BlockerModalProps, BlockersTabProps, HistoryTab(), HistoryTabProps, TimelineEntry, JcgSpecsDrawerProps (+68 more)

### Community 1 - "WhatsappInboxPanel.tsx"
Cohesion: 0.06
Nodes (80): addDaysISO(), authorizeBearerSecret(), buildDeterministicEngineerDispatches(), buildSlotFromCandidate(), buildDeterministicSiteAnalysis(), buildEnrichedSitePlansFromAnalyses(), buildFallbackErpInsights(), buildJcgSopReferenceText() (+72 more)

### Community 2 - "App.tsx"
Cohesion: 0.06
Nodes (54): handler(), VercelLikeRequest, VercelLikeResponse, ErpInsightsTabProps, AiHandlerResult, loadLatestErpSnapshot(), withTimeout(), buildAllErpSnapshotRagChunks() (+46 more)

### Community 3 - "ai-actions.ts"
Cohesion: 0.05
Nodes (48): dependencies, dotenv@^17.2.3, express@^4.21.2, lucide-react@^0.546.0, react@^19.0.1, react-dom@^19.0.1, @supabase/supabase-js@^2.121.0, @tailwindcss/vite@^4.3.3 (+40 more)

### Community 4 - "gemini-keys.ts"
Cohesion: 0.07
Nodes (42): AiHelperDrawer(), handleKeyDown(), handleSubmit(), sendMessage(), AiHelperDrawerProps, ChatMessage, getActionCategoryLabel(), QUICK_PROMPTS (+34 more)

### Community 5 - "jadan-erp.ts"
Cohesion: 0.07
Nodes (43): ConvertActionKind, ErpSubTab, INITIAL_QUEUE_STATE, SiteQueueState, SiteQueueStatus, DEFAULT_ERP_URL, ERP_FETCH_TIMEOUT_MS, ERP_LOGIN_TIMEOUT_MS (+35 more)

### Community 6 - "server.ts"
Cohesion: 0.08
Nodes (29): handler(), VercelLikeRequest, VercelLikeResponse, handler(), VercelLikeRequest, VercelLikeResponse, handler(), VercelLikeRequest (+21 more)

### Community 7 - "whatsapp-batch.ts"
Cohesion: 0.09
Nodes (33): cleanMagicTextField(), cleanTextLinesField(), computeWhatsappDedupeKey(), extractNewWhatsappLines(), isRecentDuplicateWhatsappMessage(), isWhatsappPlaceholderNoise(), LOOSE_INGEST_KEYS, normalizeSingleWhatsappLine() (+25 more)

### Community 8 - "rag-server.ts"
Cohesion: 0.11
Nodes (29): INTERVAL_PRESETS, SettingsDrawerProps, ToggleRowProps, formatRelativeTime(), ALLOWED_AI_MODELS, ALLOWED_MODEL_SET, AllowedAiModel, AppSettings (+21 more)

### Community 9 - "ai-server.ts"
Cohesion: 0.09
Nodes (30): cleanSingleToken(), DEFAULT_BATCH_PER_ATTEMPT_TIMEOUT_MS, DEFAULT_CHAT_PER_ATTEMPT_TIMEOUT_MS, DEFAULT_FALLBACK_MODEL, DEFAULT_FALLBACK_PER_ATTEMPT_TIMEOUT_MS, DEFAULT_FALLBACK_RESERVE_MS, DEFAULT_PRIMARY_MODEL_MAX_SLOTS, DEFAULT_PRIMARY_MODEL_PER_ATTEMPT_TIMEOUT_MS (+22 more)

### Community 10 - "domain-utils.ts"
Cohesion: 0.09
Nodes (27): handler(), VercelLikeRequest, VercelLikeResponse, AI_RESPONSE_JSON_SCHEMA, AI_AUTH_TIMEOUT_MS, AI_RATE_LIMIT_MAX_REQUESTS, AI_RATE_LIMIT_WINDOW_MS, AI_SERVER_TIMEOUT_MS (+19 more)

### Community 11 - "buildCompactErpDigest"
Cohesion: 0.14
Nodes (30): asArray(), asNum(), asRecord(), asStr(), buildCompactErpDigest(), recordProjectDate(), resolveActiveProject(), resolveProjectName() (+22 more)

### Community 12 - "steps"
Cohesion: 0.16
Nodes (24): getHeaderValue(), timingSafeMatch(), verifyAiCaller(), JCG_SKILLS, JcgSkillDef, selectRelevantSkills(), buildDailySummaryChunkContent(), buildWhatsappChunkContent() (+16 more)

### Community 13 - "ErpInsightsTab"
Cohesion: 0.08
Nodes (24): concurrency, cancel-in-progress, group, name, runs-on, steps, jobs, graphify (+16 more)

### Community 14 - "package.json"
Cohesion: 0.09
Nodes (21): buildAuthHeaders(), dispatchPriorityTextClass(), ErpInsightsTab(), handleAddManualPin(), handleRemoveManualPin(), handleSyncNow(), ExpandableSection(), formatRelativeTime() (+13 more)

### Community 15 - "erp-rag.ts"
Cohesion: 0.18
Nodes (17): @google/genai@^2.4.0, @google/genai, @supabase/supabase-js, AI_KEY_ROTATION_SETTINGS_KEY, DB_LOOKUP_TIMEOUT_MS, DB_WRITE_TIMEOUT_MS, getWorkingAiKeyIndexFromDb(), getWorkingAiKeyStateFromDb() (+9 more)

### Community 16 - "database.ts"
Cohesion: 0.11
Nodes (18): maxDuration, maxDuration, maxDuration, maxDuration, maxDuration, maxDuration, buildCommand, crons (+10 more)

### Community 17 - "whatsapp-server.ts"
Cohesion: 0.11
Nodes (17): compilerOptions, allowImportingTsExtensions, allowJs, experimentalDecorators, isolatedModules, jsx, lib, module (+9 more)

### Community 18 - "gemini-keys.test.ts"
Cohesion: 0.21
Nodes (14): handler(), maxDuration, VercelLikeRequest, VercelLikeResponse, createServiceSupabaseClient(), handleAiKeyDiagnosticsRequest(), KeyProbeResult, probeSingleKey() (+6 more)

### Community 19 - "jcg-standards.ts"
Cohesion: 0.13
Nodes (6): App(), handleDeleteDailySummary(), BlockerModal(), BlockersTab(), JcgSpecsDrawer(), deleteDailySummary()

### Community 20 - "functions"
Cohesion: 0.32
Nodes (14): executeWithGeminiKeyFailover(), executeWithModelFallback(), extractErrorStatus(), getCombinedErrorText(), getModelTimeoutProfile(), invokeNonBlocking(), isAbortOrTimeoutError(), isInvalidApiKeyMessage() (+6 more)

### Community 21 - "compilerOptions"
Cohesion: 0.20
Nodes (14): combineDistinctText(), compactValueToText(), extractFlexibleLineItems(), extractNextDayPlanItems(), pushValues(), extractNumberedReportSectionLines(), extractRawFallbackText(), extractRowLabelList() (+6 more)

### Community 22 - "ai-key-diagnostics.ts"
Cohesion: 0.15
Nodes (12): background_color, categories, description, display, icons, id, name, orientation (+4 more)

### Community 23 - "handleWhatsappIngestRequest"
Cohesion: 0.22
Nodes (10): handleAddCuringTimer(), handleToggleCuringTimerCompleted(), createSeedWorkspace(), fetchWorkspace(), insertBlocker(), insertCuringTimer(), loadLocalWorkspace(), makeId() (+2 more)

### Community 24 - "SitesTab.tsx"
Cohesion: 0.15
Nodes (8): handleApplyAiActions(), handleCreateBlocker(), handleSaveSiteLog(), handleSaveSummary(), handleUpdateBlockerStatus(), updateBlockerStatus(), upsertDailySummary(), upsertSiteLog()

### Community 25 - "manifest.json"
Cohesion: 0.22
Nodes (13): extractArrayFromMaybeMap(), extractCookieHeaderFromResponse(), extractMetaCsrfToken(), extractReportCandidates(), fetchJadanErpRawPayloads(), buildAuthHeaders(), getEndpoint(), fetchJsonWithTimeout() (+5 more)

### Community 27 - "fetchJadanErpRawPayloads"
Cohesion: 0.29
Nodes (6): NAV_ITEMS, AuthGate(), AuthGateProps, isSupabaseConfigured, supabase, AppTab

### Community 28 - "SopTimersTab.tsx"
Cohesion: 0.22
Nodes (5): readLocalSettings(), SettingsDrawer(), handleSave(), ToggleRow(), writeLocalSettings()

### Community 29 - "ai-actions.test.ts"
Cohesion: 0.28
Nodes (8): config, handler(), readRawRequestStream(), VercelLikeRequest, VercelLikeResponse, escapeControlCharsInsideJsonStrings(), extractKnownJsonFieldsFallback(), parseLooseWhatsappIngestBody()

### Community 30 - "extractFlexibleLineItems"
Cohesion: 0.31
Nodes (8): DiagnosticsPayload, formatShortTime(), getAuthHeaders(), KeyDiagnosticsPanel(), runProbe(), KeyEvent, KeyProbeResult, KeySlotMeta

### Community 31 - "dependencies"
Cohesion: 0.33
Nodes (7): HoldPointCard(), handleApprove(), handleCheckItem(), handleNotesChange(), persist(), SopTimersTab(), getTodayISO()

### Community 32 - "vite.config.ts"
Cohesion: 0.38
Nodes (4): PWAInstallButton(), PWAInstallButtonProps, BeforeInstallPromptEvent, usePWAInstall()

### Community 33 - "scripts"
Cohesion: 0.40
Nodes (4): handleToggleRoutine(), handleToggleSiteRoutineItem(), upsertRoutineCheck(), isSiteRoutineKeyForItem()

### Community 34 - "main.tsx"
Cohesion: 0.47
Nodes (4): SETTINGS_DEDUPE_KEY, envBaseSettings(), resolveBatchIntervalMinutes(), resolveCostEfficientModel()

## Knowledge Gaps
- **11 thin communities (<3 nodes) omitted from report** — run `graphify query` to explore isolated nodes.

## Suggested Questions
_Questions this graph is uniquely positioned to answer:_

- **Why does `App()` connect `jcg-standards.ts` to `erp-server.ts`, `gemini-keys.ts`, `package.json`, `handleWhatsappIngestRequest`, `SitesTab.tsx`, `fetchJadanErpRawPayloads`, `SopTimersTab.tsx`, `dependencies`, `vite.config.ts`, `scripts`, `LongPressCheckButton`, `extractTokensFromRaw`, `handleClearResolvedBlockers`, `handleDeleteBlocker`, `handleDeleteCuringTimer`, `handleDeleteHoldPoint`, `handleDeleteSiteLog`, `handleSaveHoldPoint`, `handleSaveMilestone`?**
  _High betweenness centrality (0.041) - this node is a cross-community bridge._
- **Should `erp-server.ts` be split into smaller, more focused modules?**
  _Cohesion score 0.06416999789606564 - nodes in this community are weakly interconnected._
- **Why does `@supabase/supabase-js` connect `erp-rag.ts` to `WhatsappInboxPanel.tsx`, `App.tsx`, `ai-actions.ts`, `domain-utils.ts`, `steps`, `gemini-keys.test.ts`, `fetchJadanErpRawPayloads`, `main.tsx`?**
  _High betweenness centrality (0.032) - this node is a cross-community bridge._
- **Should `WhatsappInboxPanel.tsx` be split into smaller, more focused modules?**
  _Cohesion score 0.05965324713488099 - nodes in this community are weakly interconnected._
- **Why does `react` connect `erp-server.ts` to `ai-actions.ts`, `gemini-keys.ts`, `jadan-erp.ts`, `rag-server.ts`, `fetchJadanErpRawPayloads`, `extractFlexibleLineItems`, `vite.config.ts`, `LongPressCheckButton`?**
  _High betweenness centrality (0.032) - this node is a cross-community bridge._
- **Should `App.tsx` be split into smaller, more focused modules?**
  _Cohesion score 0.06400409626216078 - nodes in this community are weakly interconnected._
- **Should `ai-actions.ts` be split into smaller, more focused modules?**
  _Cohesion score 0.05152394775036284 - nodes in this community are weakly interconnected._