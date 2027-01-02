# Graph Report - PM-Guide  (2027-01-02)

## Corpus Check
- cluster-only mode — file stats not available

## Summary
- 929 nodes · 2456 edges · 37 communities (36 shown, 1 thin omitted)
- Extraction: 100% EXTRACTED · 0% INFERRED · 0% AMBIGUOUS · INFERRED: 2 edges (avg confidence: 0.85)
- Token cost: 0 input · 0 output

## Graph Freshness
- Built from commit: `fcccb6c9`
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
1. `handleWhatsappProcessRequest()` - 39 edges
2. `App()` - 38 edges
3. `handleErpSyncRequest()` - 36 edges
4. `buildCompactErpDigest()` - 35 edges
5. `handleErpFinalizeDispatch()` - 29 edges
6. `extractClientIp()` - 26 edges
7. `WhatsappInboxPanel()` - 25 edges
8. `handleAiChatRequest()` - 25 edges
9. `ErpInsightsTab()` - 24 edges
10. `Site` - 21 edges

## Surprising Connections (you probably didn't know these)
- `handler()` --calls--> `extractClientIp()`  [EXTRACTED]
  api/erp/latest.ts → src/lib/ai-server.ts
- `startServer()` --calls--> `handleErpLatestRequest()`  [EXTRACTED]
  server.ts → src/lib/erp-server.ts
- `handler()` --calls--> `handleErpSyncRequest()`  [EXTRACTED]
  api/erp/sync.ts → src/lib/erp-server.ts
- `erpSyncHandler()` --calls--> `handleErpSyncRequest()`  [EXTRACTED]
  server.ts → src/lib/erp-server.ts
- `handler()` --calls--> `handleWhatsappProcessRequest()`  [EXTRACTED]
  api/ai/whatsapp-process.ts → src/lib/whatsapp-server.ts

## Import Cycles
- 2-file cycle: `src/lib/ai-server.ts -> src/lib/rag-server.ts -> src/lib/ai-server.ts`

## Communities (37 total, 1 thin omitted)

### Community 0 - "erp-server.ts"
Cohesion: 0.05
Nodes (84): handler(), VercelLikeRequest, VercelLikeResponse, addDaysISO(), authorizeBearerSecret(), buildDeterministicEngineerDispatches(), buildSlotFromCandidate(), buildDeterministicSiteAnalysis() (+76 more)

### Community 1 - "WhatsappInboxPanel.tsx"
Cohesion: 0.05
Nodes (50): AuthGateProps, DiagnosticsPayload, formatShortTime(), getAuthHeaders(), KeyDiagnosticsPanel(), runProbe(), KeyEvent, KeyProbeResult (+42 more)

### Community 2 - "App.tsx"
Cohesion: 0.05
Nodes (46): App(), handleAddCuringTimer(), handleClearCompletedCuringTimers(), handleClearResolvedBlockers(), handleCreateBlocker(), handleDeleteBlocker(), handleDeleteCuringTimer(), handleDeleteDailySummary() (+38 more)

### Community 3 - "ai-actions.ts"
Cohesion: 0.07
Nodes (36): AiHelperDrawer(), handleKeyDown(), handleSubmit(), sendMessage(), AiHelperDrawerProps, ChatMessage, getActionCategoryLabel(), QUICK_PROMPTS (+28 more)

### Community 4 - "gemini-keys.ts"
Cohesion: 0.09
Nodes (41): DEFAULT_BATCH_PER_ATTEMPT_TIMEOUT_MS, DEFAULT_CHAT_PER_ATTEMPT_TIMEOUT_MS, DEFAULT_FALLBACK_MODEL, DEFAULT_FALLBACK_PER_ATTEMPT_TIMEOUT_MS, DEFAULT_FALLBACK_RESERVE_MS, DEFAULT_PRIMARY_MODEL_MAX_SLOTS, DEFAULT_PRIMARY_MODEL_PER_ATTEMPT_TIMEOUT_MS, DEFAULT_RATE_LIMIT_COOLDOWN_MS (+33 more)

### Community 5 - "jadan-erp.ts"
Cohesion: 0.08
Nodes (40): ConvertActionKind, ErpSubTab, INITIAL_QUEUE_STATE, SiteQueueState, SiteQueueStatus, DEFAULT_ERP_URL, ERP_FETCH_TIMEOUT_MS, ERP_LOGIN_TIMEOUT_MS (+32 more)

### Community 6 - "server.ts"
Cohesion: 0.08
Nodes (29): handler(), VercelLikeRequest, VercelLikeResponse, handler(), VercelLikeRequest, VercelLikeResponse, handler(), VercelLikeRequest (+21 more)

### Community 7 - "whatsapp-batch.ts"
Cohesion: 0.10
Nodes (29): extractNewWhatsappLines(), isRecentDuplicateWhatsappMessage(), isWhatsappPlaceholderNoise(), LOOSE_INGEST_KEYS, normalizeSingleWhatsappLine(), normalizeWhatsappChatKey(), normalizeWhatsappLines(), PendingWhatsappRow (+21 more)

### Community 8 - "rag-server.ts"
Cohesion: 0.12
Nodes (28): AiHandlerResult, loadLatestErpSnapshot(), withTimeout(), DEFAULT_RAG_PER_ATTEMPT_TIMEOUT_MS, redactPotentialApiKeys(), buildBlockerChunkContent(), buildDailySummaryChunkContent(), buildStaticSopChunks() (+20 more)

### Community 9 - "ai-server.ts"
Cohesion: 0.10
Nodes (26): handler(), VercelLikeRequest, VercelLikeResponse, AI_MAX_SNAPSHOT_BYTES, AI_AUTH_TIMEOUT_MS, AI_RATE_LIMIT_MAX_REQUESTS, AI_RATE_LIMIT_WINDOW_MS, AI_SERVER_TIMEOUT_MS (+18 more)

### Community 10 - "domain-utils.ts"
Cohesion: 0.18
Nodes (21): handleToggleSiteRoutineItem(), RoutineTab(), handleCopyReport(), SiteCheckSheetModal(), addDaysISO(), computeCuringStatus(), computeSiteCheckProgress(), countCompletedRoutine() (+13 more)

### Community 11 - "buildCompactErpDigest"
Cohesion: 0.13
Nodes (26): asArray(), asNum(), asRecord(), asStr(), buildCompactErpDigest(), recordProjectDate(), resolveActiveProject(), resolveProjectName() (+18 more)

### Community 12 - "steps"
Cohesion: 0.08
Nodes (24): concurrency, cancel-in-progress, group, name, runs-on, steps, jobs, graphify (+16 more)

### Community 13 - "ErpInsightsTab"
Cohesion: 0.09
Nodes (21): buildAuthHeaders(), dispatchPriorityTextClass(), ErpInsightsTab(), handleAddManualPin(), handleRemoveManualPin(), handleSyncNow(), ExpandableSection(), formatRelativeTime() (+13 more)

### Community 14 - "package.json"
Cohesion: 0.12
Nodes (23): devDependencies, autoprefixer@^10.4.21, esbuild@^0.25.0, tailwindcss@^4.3.3, tsx@^4.21.0, @types/express@^4.17.21, @types/node@^22.14.0, @types/react@^19.3.0 (+15 more)

### Community 15 - "erp-rag.ts"
Cohesion: 0.22
Nodes (20): buildAllErpSnapshotRagChunks(), buildErpOverviewRagChunk(), buildErpRoutesRagChunk(), buildErpSiteRagChunk(), cleanErpTextForContext(), ErpRagChunkDraft, ErpSnapshotLikeForAi, findMatchingSiteId() (+12 more)

### Community 16 - "database.ts"
Cohesion: 0.20
Nodes (19): BlockersTabProps, HistoryTabProps, TimelineEntry, RoutineTabProps, SiteCheckSheetModalProps, SiteCardProps, SitesTabProps, SiteToggleKey (+11 more)

### Community 17 - "whatsapp-server.ts"
Cohesion: 0.18
Nodes (20): isNoteAlreadyInLogs(), getHeaderValue(), getSupabaseServerConfig(), timingSafeMatch(), verifyAiCaller(), JCG_SKILLS, JcgSkillDef, selectRelevantSkills() (+12 more)

### Community 18 - "gemini-keys.test.ts"
Cohesion: 0.17
Nodes (18): @google/genai@^2.4.0, @google/genai, @supabase/supabase-js, AI_KEY_ROTATION_SETTINGS_KEY, DB_LOOKUP_TIMEOUT_MS, DB_WRITE_TIMEOUT_MS, getWorkingAiKeyIndexFromDb(), getWorkingAiKeyStateFromDb() (+10 more)

### Community 19 - "jcg-standards.ts"
Cohesion: 0.14
Nodes (16): BlockerModal(), BlockerModalProps, AiWorkspaceSnapshot, BLOCKER_CATEGORIES, CuringRule, ENGINEERS, FOCUS_TAGS, INITIAL_SITES (+8 more)

### Community 20 - "functions"
Cohesion: 0.11
Nodes (18): maxDuration, maxDuration, maxDuration, maxDuration, maxDuration, maxDuration, buildCommand, crons (+10 more)

### Community 21 - "compilerOptions"
Cohesion: 0.11
Nodes (17): compilerOptions, allowImportingTsExtensions, allowJs, experimentalDecorators, isolatedModules, jsx, lib, module (+9 more)

### Community 22 - "ai-key-diagnostics.ts"
Cohesion: 0.20
Nodes (15): handler(), maxDuration, VercelLikeRequest, VercelLikeResponse, createServiceSupabaseClient(), handleAiKeyDiagnosticsRequest(), KeyProbeResult, probeSingleKey() (+7 more)

### Community 23 - "handleWhatsappIngestRequest"
Cohesion: 0.17
Nodes (14): config, handler(), readRawRequestStream(), VercelLikeRequest, VercelLikeResponse, cleanMagicTextField(), cleanTextLinesField(), computeWhatsappDedupeKey() (+6 more)

### Community 24 - "SitesTab.tsx"
Cohesion: 0.19
Nodes (9): HistoryTab(), SaveIndicator(), SaveIndicatorProps, LongPressCheckButtonProps, SiteCard(), SitesTab(), countSiteChecks(), isSiteIncomplete() (+1 more)

### Community 25 - "manifest.json"
Cohesion: 0.15
Nodes (12): background_color, categories, description, display, icons, id, name, orientation (+4 more)

### Community 26 - "lucide-react"
Cohesion: 0.21
Nodes (9): lucide-react, react, JcgSpecsDrawer(), JcgSpecsDrawerProps, PWAInstallButton(), PWAInstallButtonProps, BeforeInstallPromptEvent, usePWAInstall() (+1 more)

### Community 27 - "fetchJadanErpRawPayloads"
Cohesion: 0.22
Nodes (13): extractArrayFromMaybeMap(), extractCookieHeaderFromResponse(), extractMetaCsrfToken(), extractReportCandidates(), fetchJadanErpRawPayloads(), buildAuthHeaders(), getEndpoint(), fetchJsonWithTimeout() (+5 more)

### Community 28 - "SopTimersTab.tsx"
Cohesion: 0.23
Nodes (11): HoldPointCard(), handleApprove(), handleCheckItem(), handleNotesChange(), persist(), HoldPointCardProps, SopSubView, CURING_RULES (+3 more)

### Community 29 - "ai-actions.test.ts"
Cohesion: 0.27
Nodes (6): handleApplyAiActions(), appendNoteLine(), isDuplicateBlockerAction(), isDuplicateCuringTimerAction(), isNearDuplicateLine(), normalizeComparableText()

### Community 30 - "extractFlexibleLineItems"
Cohesion: 0.27
Nodes (11): extractFlexibleLineItems(), extractNextDayPlanItems(), pushValues(), extractNumberedReportSectionLines(), extractRawFallbackText(), extractRowLabelList(), extractSectionArrayItems(), firstNonEmptyValue() (+3 more)

### Community 31 - "dependencies"
Cohesion: 0.20
Nodes (10): dependencies, dotenv@^17.2.3, express@^4.21.2, lucide-react@^0.546.0, react@^19.0.1, @supabase/supabase-js@^2.121.0, vite@^8.3.0, dotenv (+2 more)

### Community 32 - "vite.config.ts"
Cohesion: 0.20
Nodes (6): @tailwindcss/vite@^4.3.3, vite-plugin-pwa@^2.0.0, @vitejs/plugin-react@^6.1.1, @tailwindcss/vite, vite-plugin-pwa, @vitejs/plugin-react

### Community 33 - "scripts"
Cohesion: 0.29
Nodes (7): scripts, build, clean, dev, lint, preview, start

### Community 35 - "LongPressCheckButton"
Cohesion: 0.50
Nodes (3): LongPressCheckButton(), clearTimer(), handlePointerMove()

### Community 36 - "extractTokensFromRaw"
Cohesion: 1.00
Nodes (3): cleanSingleToken(), extractTokensFromRaw(), stripOuterQuotes()

## Knowledge Gaps
- **1 thin communities (<3 nodes) omitted from report** — run `graphify query` to explore isolated nodes.

## Suggested Questions
_Questions this graph is uniquely positioned to answer:_

- **Why does `App()` connect `App.tsx` to `WhatsappInboxPanel.tsx`, `ai-actions.ts`, `domain-utils.ts`, `ErpInsightsTab`, `jcg-standards.ts`, `SitesTab.tsx`, `lucide-react`, `ai-actions.test.ts`, `main.tsx`?**
  _High betweenness centrality (0.042) - this node is a cross-community bridge._
- **Should `erp-server.ts` be split into smaller, more focused modules?**
  _Cohesion score 0.054075235109717866 - nodes in this community are weakly interconnected._
- **Why does `@supabase/supabase-js` connect `gemini-keys.test.ts` to `erp-server.ts`, `WhatsappInboxPanel.tsx`, `rag-server.ts`, `ai-server.ts`, `package.json`, `whatsapp-server.ts`, `ai-key-diagnostics.ts`, `dependencies`?**
  _High betweenness centrality (0.035) - this node is a cross-community bridge._
- **Should `WhatsappInboxPanel.tsx` be split into smaller, more focused modules?**
  _Cohesion score 0.050239234449760764 - nodes in this community are weakly interconnected._
- **Why does `react` connect `lucide-react` to `WhatsappInboxPanel.tsx`, `App.tsx`, `ai-actions.ts`, `jadan-erp.ts`, `domain-utils.ts`, `package.json`, `database.ts`, `jcg-standards.ts`, `SitesTab.tsx`, `SopTimersTab.tsx`, `dependencies`?**
  _High betweenness centrality (0.032) - this node is a cross-community bridge._
- **Should `App.tsx` be split into smaller, more focused modules?**
  _Cohesion score 0.050724637681159424 - nodes in this community are weakly interconnected._
- **Should `ai-actions.ts` be split into smaller, more focused modules?**
  _Cohesion score 0.07308970099667775 - nodes in this community are weakly interconnected._