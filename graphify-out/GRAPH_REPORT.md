# Graph Report - PM-Guide  (2027-01-02)

## Corpus Check
- cluster-only mode — file stats not available

## Summary
- 976 nodes · 2601 edges · 37 communities (34 shown, 3 thin omitted)
- Extraction: 100% EXTRACTED · 0% INFERRED · 0% AMBIGUOUS · INFERRED: 2 edges (avg confidence: 0.85)
- Token cost: 0 input · 0 output

## Graph Freshness
- Built from commit: `93f3720d`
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

## God Nodes (most connected - your core abstractions)
1. `buildCompactErpDigest()` - 40 edges
2. `App()` - 39 edges
3. `handleWhatsappProcessRequest()` - 37 edges
4. `handleErpSyncRequest()` - 36 edges
5. `handleErpFinalizeDispatch()` - 30 edges
6. `ErpInsightsTab()` - 29 edges
7. `WhatsappInboxPanel()` - 28 edges
8. `extractClientIp()` - 26 edges
9. `handleAiChatRequest()` - 25 edges
10. `Site` - 21 edges

## Surprising Connections (you probably didn't know these)
- `handler()` --calls--> `extractClientIp()`  [EXTRACTED]
  api/erp/latest.ts → src/lib/ai-server.ts
- `handler()` --calls--> `extractClientIp()`  [EXTRACTED]
  api/erp/sync.ts → src/lib/ai-server.ts
- `startServer()` --calls--> `handleErpLatestRequest()`  [EXTRACTED]
  server.ts → src/lib/erp-server.ts
- `erpSyncHandler()` --calls--> `handleErpSyncRequest()`  [EXTRACTED]
  server.ts → src/lib/erp-server.ts
- `handler()` --calls--> `extractClientIp()`  [EXTRACTED]
  api/ai/key-diagnostics.ts → src/lib/ai-server.ts

## Import Cycles
- 2-file cycle: `src/lib/ai-server.ts -> src/lib/rag-server.ts -> src/lib/ai-server.ts`

## Communities (37 total, 3 thin omitted)

### Community 0 - "erp-server.ts"
Cohesion: 0.05
Nodes (90): handler(), VercelLikeRequest, VercelLikeResponse, handler(), maxDuration, VercelLikeRequest, VercelLikeResponse, trimAtWordBoundary() (+82 more)

### Community 1 - "WhatsappInboxPanel.tsx"
Cohesion: 0.06
Nodes (75): handler(), maxDuration, VercelLikeRequest, VercelLikeResponse, @google/genai, @supabase/supabase-js, createServiceSupabaseClient(), handleAiKeyDiagnosticsRequest() (+67 more)

### Community 2 - "App.tsx"
Cohesion: 0.05
Nodes (50): App(), handleAddCuringTimer(), handleApplyAiActions(), handleArchiveBlocker(), handleArchiveResolvedBlockers(), handleClearCompletedCuringTimers(), handleCreateBlocker(), handleDeleteBlocker() (+42 more)

### Community 3 - "ai-actions.ts"
Cohesion: 0.06
Nodes (40): AiHelperDrawer(), handleKeyDown(), handleSubmit(), sendMessage(), ChatMessage, getActionCategoryLabel(), QUICK_PROMPTS, OfflineBanner() (+32 more)

### Community 4 - "gemini-keys.ts"
Cohesion: 0.05
Nodes (50): buildAuthHeaders(), ConvertActionKind, dispatchPriorityTextClass(), ErpInsightsTab(), handleAddManualPin(), handleRemoveManualPin(), handleSyncNow(), ErpSubTab (+42 more)

### Community 5 - "jadan-erp.ts"
Cohesion: 0.16
Nodes (31): lucide-react, BlockersTabProps, ErpInsightsTabProps, HistoryTabProps, TimelineEntry, RoutineTabProps, SaveIndicator(), SaveIndicatorProps (+23 more)

### Community 6 - "server.ts"
Cohesion: 0.09
Nodes (34): cleanMagicTextField(), cleanTextLinesField(), computeWhatsappDedupeKey(), extractNewWhatsappLines(), isRecentDuplicateWhatsappMessage(), isWhatsappPlaceholderNoise(), LOOSE_INGEST_KEYS, normalizeSingleWhatsappLine() (+26 more)

### Community 7 - "whatsapp-batch.ts"
Cohesion: 0.12
Nodes (25): handleToggleSiteRoutineItem(), HistoryTab(), RoutineTab(), handleCopyReport(), SiteCheckSheetModal(), SiteCard(), SitesTab(), computeCuringStatus() (+17 more)

### Community 8 - "rag-server.ts"
Cohesion: 0.08
Nodes (33): combineDistinctText(), compactValueToText(), diffDaysISO(), ERP_FETCH_TIMEOUT_MS, ERP_LOGIN_TIMEOUT_MS, ErpConfig, ErpDigestAttendanceSummary, ErpDigestDocument (+25 more)

### Community 9 - "ai-server.ts"
Cohesion: 0.12
Nodes (29): HoldPointCard(), handleApprove(), handleCheckItem(), handleNotesChange(), persist(), SopTimersTab(), buildAllErpSnapshotRagChunks(), buildErpOverviewRagChunk() (+21 more)

### Community 10 - "domain-utils.ts"
Cohesion: 0.11
Nodes (27): handler(), VercelLikeRequest, VercelLikeResponse, withTimeout(), DEFAULT_RAG_PER_ATTEMPT_TIMEOUT_MS, buildBlockerChunkContent(), buildDailySummaryChunkContent(), buildStaticSopChunks() (+19 more)

### Community 11 - "buildCompactErpDigest"
Cohesion: 0.09
Nodes (25): handler(), VercelLikeRequest, VercelLikeResponse, AI_AUTH_TIMEOUT_MS, AI_RATE_LIMIT_MAX_REQUESTS, AI_RATE_LIMIT_WINDOW_MS, AI_SERVER_TIMEOUT_MS, AiHandlerResult (+17 more)

### Community 12 - "steps"
Cohesion: 0.08
Nodes (24): concurrency, cancel-in-progress, group, name, runs-on, steps, jobs, graphify (+16 more)

### Community 13 - "ErpInsightsTab"
Cohesion: 0.11
Nodes (21): AiHelperDrawerProps, BlockerModal(), BlockerModalProps, WhatsappInboxPanelProps, AiChatAction, AiWorkspaceSnapshot, BLOCKER_CATEGORIES, CURING_RULES (+13 more)

### Community 14 - "package.json"
Cohesion: 0.19
Nodes (25): asArray(), asNum(), asRecord(), asStr(), buildCompactErpDigest(), recordProjectDate(), resolveActiveProject(), resolveProjectName() (+17 more)

### Community 15 - "erp-rag.ts"
Cohesion: 0.12
Nodes (23): devDependencies, autoprefixer@^10.4.21, esbuild@^0.25.0, tailwindcss@^4.3.3, tsx@^4.21.0, @types/express@^4.17.21, @types/node@^22.14.0, @types/react@^19.3.0 (+15 more)

### Community 16 - "database.ts"
Cohesion: 0.21
Nodes (19): getHeaderValue(), timingSafeMatch(), formatRagHitsForPrompt(), evaluateBatchCooldown(), sanitizeWhatsappBatchResults(), sanitizeWhatsappDailyContext(), selectNextBatchRows(), shouldAutoArchiveProcessedItem() (+11 more)

### Community 17 - "whatsapp-server.ts"
Cohesion: 0.18
Nodes (16): handler(), VercelLikeRequest, VercelLikeResponse, handler(), VercelLikeRequest, VercelLikeResponse, getSupabaseServerConfig(), handleAiStatusRequest() (+8 more)

### Community 18 - "gemini-keys.test.ts"
Cohesion: 0.14
Nodes (14): INTERVAL_PRESETS, readLocalSettings(), SettingsDrawer(), handleSave(), SettingsDrawerProps, ToggleRow(), ToggleRowProps, writeLocalSettings() (+6 more)

### Community 19 - "jcg-standards.ts"
Cohesion: 0.11
Nodes (18): maxDuration, maxDuration, maxDuration, maxDuration, maxDuration, maxDuration, buildCommand, crons (+10 more)

### Community 20 - "functions"
Cohesion: 0.16
Nodes (12): handler(), VercelLikeRequest, VercelLikeResponse, __dirname, __filename, startServer(), erpSyncHandler(), keyDiagHandler() (+4 more)

### Community 21 - "compilerOptions"
Cohesion: 0.11
Nodes (17): compilerOptions, allowImportingTsExtensions, allowJs, experimentalDecorators, isolatedModules, jsx, lib, module (+9 more)

### Community 22 - "ai-key-diagnostics.ts"
Cohesion: 0.16
Nodes (12): AuthGate(), AuthGateProps, DiagnosticsPayload, formatShortTime(), getAuthHeaders(), KeyDiagnosticsPanel(), runProbe(), KeyEvent (+4 more)

### Community 23 - "handleWhatsappIngestRequest"
Cohesion: 0.21
Nodes (15): buildTomorrowEngineerPlan(), addSite(), BuildTomorrowEngineerPlanInput, classifyTomorrowPriority(), clusterForSite(), formatMinutes(), normalizeKey(), PRIORITY_RANK (+7 more)

### Community 24 - "SitesTab.tsx"
Cohesion: 0.22
Nodes (13): ALLOWED_AI_MODELS, ALLOWED_MODEL_SET, AppSettings, asTrimmedStr(), DEFAULT_APP_SETTINGS, sanitizeWhatsappDailySummaryDraft(), SETTINGS_DEDUPE_KEY, SETTINGS_LOCAL_KEY (+5 more)

### Community 26 - "lucide-react"
Cohesion: 0.15
Nodes (12): background_color, categories, description, display, icons, id, name, orientation (+4 more)

### Community 27 - "fetchJadanErpRawPayloads"
Cohesion: 0.21
Nodes (8): react, JcgSpecsDrawer(), JcgSpecsDrawerProps, PWAInstallButton(), PWAInstallButtonProps, BeforeInstallPromptEvent, usePWAInstall(), JCG_SPECS

### Community 28 - "SopTimersTab.tsx"
Cohesion: 0.18
Nodes (11): handleAcceptSummaryDraft(), DEFAULT_WA_CONTACTS, extractManagedContextBlock(), findRuleInText(), SELF_SENDER_PREFIX, shiftIsoDate(), upsertManagedContextBlock(), WA_CONTACT_ROLES (+3 more)

### Community 29 - "ai-actions.test.ts"
Cohesion: 0.18
Nodes (11): dependencies, dotenv@^17.2.3, express@^4.21.2, @google/genai@^2.4.0, lucide-react@^0.546.0, react@^19.0.1, @supabase/supabase-js@^2.121.0, vite@^8.3.0 (+3 more)

### Community 30 - "extractFlexibleLineItems"
Cohesion: 0.27
Nodes (11): extractFlexibleLineItems(), extractNextDayPlanItems(), pushValues(), extractNumberedReportSectionLines(), extractRawFallbackText(), extractRowLabelList(), extractSectionArrayItems(), firstNonEmptyValue() (+3 more)

### Community 31 - "dependencies"
Cohesion: 0.20
Nodes (6): @tailwindcss/vite@^4.3.3, vite-plugin-pwa@^2.0.0, @vitejs/plugin-react@^6.1.1, @tailwindcss/vite, vite-plugin-pwa, @vitejs/plugin-react

### Community 32 - "vite.config.ts"
Cohesion: 0.28
Nodes (8): config, handler(), readRawRequestStream(), VercelLikeRequest, VercelLikeResponse, escapeControlCharsInsideJsonStrings(), extractKnownJsonFieldsFallback(), parseLooseWhatsappIngestBody()

### Community 33 - "scripts"
Cohesion: 0.29
Nodes (7): scripts, build, clean, dev, lint, preview, start

### Community 36 - "extractTokensFromRaw"
Cohesion: 0.50
Nodes (3): LongPressCheckButton(), clearTimer(), handlePointerMove()

## Knowledge Gaps
- **3 thin communities (<3 nodes) omitted from report** — run `graphify query` to explore isolated nodes.

## Suggested Questions
_Questions this graph is uniquely positioned to answer:_

- **Why does `App()` connect `App.tsx` to `ai-actions.ts`, `gemini-keys.ts`, `whatsapp-batch.ts`, `ai-server.ts`, `ErpInsightsTab`, `gemini-keys.test.ts`, `ai-key-diagnostics.ts`, `fetchJadanErpRawPayloads`, `main.tsx`, `LongPressCheckButton`?**
  _High betweenness centrality (0.045) - this node is a cross-community bridge._
- **Should `erp-server.ts` be split into smaller, more focused modules?**
  _Cohesion score 0.05173572228443449 - nodes in this community are weakly interconnected._
- **Why does `react` connect `fetchJadanErpRawPayloads` to `App.tsx`, `ai-actions.ts`, `gemini-keys.ts`, `jadan-erp.ts`, `ErpInsightsTab`, `erp-rag.ts`, `gemini-keys.test.ts`, `ai-key-diagnostics.ts`, `SitesTab.tsx`, `ai-actions.test.ts`?**
  _High betweenness centrality (0.032) - this node is a cross-community bridge._
- **Should `WhatsappInboxPanel.tsx` be split into smaller, more focused modules?**
  _Cohesion score 0.05802469135802469 - nodes in this community are weakly interconnected._
- **Why does `@supabase/supabase-js` connect `WhatsappInboxPanel.tsx` to `erp-server.ts`, `domain-utils.ts`, `buildCompactErpDigest`, `erp-rag.ts`, `database.ts`, `whatsapp-server.ts`, `ai-key-diagnostics.ts`, `ai-actions.test.ts`?**
  _High betweenness centrality (0.031) - this node is a cross-community bridge._
- **Should `App.tsx` be split into smaller, more focused modules?**
  _Cohesion score 0.04946727549467275 - nodes in this community are weakly interconnected._
- **Should `ai-actions.ts` be split into smaller, more focused modules?**
  _Cohesion score 0.05952380952380952 - nodes in this community are weakly interconnected._