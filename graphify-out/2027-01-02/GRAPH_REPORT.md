# Graph Report - PM-Guide  (2027-01-02)

## Corpus Check
- cluster-only mode — file stats not available

## Summary
- 975 nodes · 2598 edges · 38 communities (36 shown, 2 thin omitted)
- Extraction: 100% EXTRACTED · 0% INFERRED · 0% AMBIGUOUS · INFERRED: 2 edges (avg confidence: 0.85)
- Token cost: 0 input · 0 output

## Graph Freshness
- Built from commit: `96c70702`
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
- HoldPointCard

## God Nodes (most connected - your core abstractions)
1. `buildCompactErpDigest()` - 40 edges
2. `App()` - 39 edges
3. `handleWhatsappProcessRequest()` - 37 edges
4. `handleErpSyncRequest()` - 36 edges
5. `handleErpFinalizeDispatch()` - 30 edges
6. `WhatsappInboxPanel()` - 28 edges
7. `ErpInsightsTab()` - 28 edges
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

## Communities (38 total, 2 thin omitted)

### Community 0 - "erp-server.ts"
Cohesion: 0.05
Nodes (90): handler(), VercelLikeRequest, VercelLikeResponse, handler(), maxDuration, VercelLikeRequest, VercelLikeResponse, addDaysISO() (+82 more)

### Community 1 - "WhatsappInboxPanel.tsx"
Cohesion: 0.05
Nodes (78): handler(), maxDuration, VercelLikeRequest, VercelLikeResponse, @google/genai@^2.4.0, @google/genai, @supabase/supabase-js, createServiceSupabaseClient() (+70 more)

### Community 2 - "App.tsx"
Cohesion: 0.05
Nodes (49): App(), handleAddCuringTimer(), handleApplyAiActions(), handleArchiveBlocker(), handleArchiveResolvedBlockers(), handleClearCompletedCuringTimers(), handleCreateBlocker(), handleDeleteBlocker() (+41 more)

### Community 3 - "ai-actions.ts"
Cohesion: 0.07
Nodes (51): handler(), VercelLikeRequest, VercelLikeResponse, AiHandlerResult, loadLatestErpSnapshot(), withTimeout(), buildAllErpSnapshotRagChunks(), buildErpOverviewRagChunk() (+43 more)

### Community 4 - "gemini-keys.ts"
Cohesion: 0.07
Nodes (41): AiHelperDrawer(), handleKeyDown(), handleSubmit(), sendMessage(), AiHelperDrawerProps, ChatMessage, getActionCategoryLabel(), QUICK_PROMPTS (+33 more)

### Community 5 - "jadan-erp.ts"
Cohesion: 0.05
Nodes (47): buildAuthHeaders(), ConvertActionKind, dispatchPriorityTextClass(), ErpInsightsTab(), handleAddManualPin(), handleRemoveManualPin(), handleSyncNow(), ErpSubTab (+39 more)

### Community 6 - "server.ts"
Cohesion: 0.13
Nodes (28): handleToggleSiteRoutineItem(), RoutineTab(), handleCopyReport(), SaveIndicator(), SiteCheckSheetModal(), SiteCard(), SitesTab(), addDaysISO() (+20 more)

### Community 7 - "whatsapp-batch.ts"
Cohesion: 0.11
Nodes (31): evaluateBatchCooldown(), extractNewWhatsappLines(), isRecentDuplicateWhatsappMessage(), isWhatsappPlaceholderNoise(), LOOSE_INGEST_KEYS, normalizeSingleWhatsappLine(), normalizeWhatsappChatKey(), normalizeWhatsappLines() (+23 more)

### Community 8 - "rag-server.ts"
Cohesion: 0.10
Nodes (24): handler(), VercelLikeRequest, VercelLikeResponse, AI_MAX_SNAPSHOT_BYTES, AI_AUTH_TIMEOUT_MS, AI_RATE_LIMIT_MAX_REQUESTS, AI_RATE_LIMIT_WINDOW_MS, AuthCheckResult (+16 more)

### Community 9 - "ai-server.ts"
Cohesion: 0.13
Nodes (27): AI_SERVER_TIMEOUT_MS, createServiceSupabaseClient(), getAllowedEmails(), getHeaderValue(), getSupabaseServerConfig(), timingSafeMatch(), verifyAiCaller(), createServiceClient() (+19 more)

### Community 10 - "domain-utils.ts"
Cohesion: 0.11
Nodes (29): combineDistinctText(), compactValueToText(), DEFAULT_ERP_URL, ERP_FETCH_TIMEOUT_MS, ERP_LOGIN_TIMEOUT_MS, ErpConfig, ErpDigestAttendanceSummary, ErpDigestDocument (+21 more)

### Community 11 - "buildCompactErpDigest"
Cohesion: 0.14
Nodes (29): asArray(), asNum(), asRecord(), asStr(), buildCompactErpDigest(), recordProjectDate(), resolveActiveProject(), resolveProjectName() (+21 more)

### Community 12 - "steps"
Cohesion: 0.08
Nodes (24): concurrency, cancel-in-progress, group, name, runs-on, steps, jobs, graphify (+16 more)

### Community 13 - "ErpInsightsTab"
Cohesion: 0.13
Nodes (19): HistoryTab(), HistoryTabProps, TimelineEntry, SaveIndicatorProps, HoldPointCardProps, SopSubView, SopTimersTabProps, CURING_RULES (+11 more)

### Community 14 - "package.json"
Cohesion: 0.12
Nodes (23): devDependencies, autoprefixer@^10.4.21, esbuild@^0.25.0, tailwindcss@^4.3.3, tsx@^4.21.0, @types/express@^4.17.21, @types/node@^22.14.0, @types/react@^19.3.0 (+15 more)

### Community 15 - "erp-rag.ts"
Cohesion: 0.13
Nodes (16): handler(), VercelLikeRequest, VercelLikeResponse, handler(), VercelLikeRequest, VercelLikeResponse, __dirname, __filename (+8 more)

### Community 16 - "database.ts"
Cohesion: 0.16
Nodes (18): ErpInsightsTabProps, buildTomorrowEngineerPlan(), addSite(), BuildTomorrowEngineerPlanInput, classifyTomorrowPriority(), clusterForSite(), formatMinutes(), normalizeKey() (+10 more)

### Community 17 - "whatsapp-server.ts"
Cohesion: 0.16
Nodes (16): formatRelativeTime(), ALLOWED_AI_MODELS, ALLOWED_MODEL_SET, AppSettings, asBool(), asTrimmedStr(), DEFAULT_APP_SETTINGS, sanitizeWhatsappContacts() (+8 more)

### Community 18 - "gemini-keys.test.ts"
Cohesion: 0.15
Nodes (15): BlockerModal(), BlockerModalProps, AiWorkspaceSnapshot, BLOCKER_CATEGORIES, CuringRule, ENGINEERS, FOCUS_TAGS, INITIAL_SITES (+7 more)

### Community 19 - "jcg-standards.ts"
Cohesion: 0.20
Nodes (13): BlockersTab(), BlockersTabProps, RoutineTabProps, SiteCheckSheetModalProps, LongPressCheckButtonProps, SiteCardProps, SitesTabProps, SiteToggleKey (+5 more)

### Community 20 - "functions"
Cohesion: 0.11
Nodes (18): maxDuration, maxDuration, maxDuration, maxDuration, maxDuration, maxDuration, buildCommand, crons (+10 more)

### Community 21 - "compilerOptions"
Cohesion: 0.16
Nodes (12): INTERVAL_PRESETS, readLocalSettings(), SettingsDrawer(), handleSave(), SettingsDrawerProps, ToggleRow(), ToggleRowProps, writeLocalSettings() (+4 more)

### Community 22 - "ai-key-diagnostics.ts"
Cohesion: 0.11
Nodes (17): compilerOptions, allowImportingTsExtensions, allowJs, experimentalDecorators, isolatedModules, jsx, lib, module (+9 more)

### Community 23 - "handleWhatsappIngestRequest"
Cohesion: 0.15
Nodes (12): background_color, categories, description, display, icons, id, name, orientation (+4 more)

### Community 25 - "manifest.json"
Cohesion: 0.23
Nodes (8): lucide-react, react, JcgSpecsDrawerProps, PWAInstallButton(), PWAInstallButtonProps, BeforeInstallPromptEvent, usePWAInstall(), JCG_SPECS

### Community 26 - "lucide-react"
Cohesion: 0.18
Nodes (11): handleAcceptSummaryDraft(), DEFAULT_WA_CONTACTS, extractManagedContextBlock(), findRuleInText(), SELF_SENDER_PREFIX, shiftIsoDate(), upsertManagedContextBlock(), WA_CONTACT_ROLES (+3 more)

### Community 27 - "fetchJadanErpRawPayloads"
Cohesion: 0.24
Nodes (12): extractFlexibleLineItems(), extractNextDayPlanItems(), pushValues(), extractNumberedReportSectionLines(), extractRawFallbackText(), extractRowLabelList(), extractSectionArrayItems(), firstNonEmptyValue() (+4 more)

### Community 28 - "SopTimersTab.tsx"
Cohesion: 0.20
Nodes (10): dependencies, dotenv@^17.2.3, express@^4.21.2, lucide-react@^0.546.0, react@^19.0.1, @supabase/supabase-js@^2.121.0, vite@^8.3.0, dotenv (+2 more)

### Community 29 - "ai-actions.test.ts"
Cohesion: 0.20
Nodes (6): @tailwindcss/vite@^4.3.3, vite-plugin-pwa@^2.0.0, @vitejs/plugin-react@^6.1.1, @tailwindcss/vite, vite-plugin-pwa, @vitejs/plugin-react

### Community 30 - "extractFlexibleLineItems"
Cohesion: 0.28
Nodes (8): config, handler(), readRawRequestStream(), VercelLikeRequest, VercelLikeResponse, escapeControlCharsInsideJsonStrings(), extractKnownJsonFieldsFallback(), parseLooseWhatsappIngestBody()

### Community 31 - "dependencies"
Cohesion: 0.31
Nodes (8): DiagnosticsPayload, formatShortTime(), getAuthHeaders(), KeyDiagnosticsPanel(), runProbe(), KeyEvent, KeyProbeResult, KeySlotMeta

### Community 32 - "vite.config.ts"
Cohesion: 0.29
Nodes (7): handler(), VercelLikeRequest, VercelLikeResponse, handleAiStatusRequest(), isProductionRuntime(), envBaseSettings(), resolveCostEfficientModel()

### Community 33 - "scripts"
Cohesion: 0.32
Nodes (4): AuthGate(), AuthGateProps, isSupabaseConfigured, supabase

### Community 34 - "main.tsx"
Cohesion: 0.29
Nodes (7): scripts, build, clean, dev, lint, preview, start

### Community 36 - "extractTokensFromRaw"
Cohesion: 0.50
Nodes (3): LongPressCheckButton(), clearTimer(), handlePointerMove()

### Community 37 - "HoldPointCard"
Cohesion: 0.70
Nodes (5): HoldPointCard(), handleApprove(), handleCheckItem(), handleNotesChange(), persist()

## Knowledge Gaps
- **2 thin communities (<3 nodes) omitted from report** — run `graphify query` to explore isolated nodes.

## Suggested Questions
_Questions this graph is uniquely positioned to answer:_

- **Why does `App()` connect `App.tsx` to `gemini-keys.ts`, `jadan-erp.ts`, `server.ts`, `ErpInsightsTab`, `gemini-keys.test.ts`, `jcg-standards.ts`, `compilerOptions`, `manifest.json`, `scripts`, `LongPressCheckButton`?**
  _High betweenness centrality (0.045) - this node is a cross-community bridge._
- **Should `erp-server.ts` be split into smaller, more focused modules?**
  _Cohesion score 0.05106382978723404 - nodes in this community are weakly interconnected._
- **Why does `react` connect `manifest.json` to `App.tsx`, `gemini-keys.ts`, `jadan-erp.ts`, `server.ts`, `ErpInsightsTab`, `package.json`, `whatsapp-server.ts`, `gemini-keys.test.ts`, `jcg-standards.ts`, `compilerOptions`, `SopTimersTab.tsx`, `dependencies`, `scripts`?**
  _High betweenness centrality (0.032) - this node is a cross-community bridge._
- **Should `WhatsappInboxPanel.tsx` be split into smaller, more focused modules?**
  _Cohesion score 0.05393000573723465 - nodes in this community are weakly interconnected._
- **Why does `@supabase/supabase-js` connect `WhatsappInboxPanel.tsx` to `erp-server.ts`, `ai-actions.ts`, `rag-server.ts`, `ai-server.ts`, `package.json`, `whatsapp-server.ts`, `SopTimersTab.tsx`, `scripts`?**
  _High betweenness centrality (0.031) - this node is a cross-community bridge._
- **Should `App.tsx` be split into smaller, more focused modules?**
  _Cohesion score 0.04961125509070714 - nodes in this community are weakly interconnected._
- **Should `ai-actions.ts` be split into smaller, more focused modules?**
  _Cohesion score 0.07138535995160314 - nodes in this community are weakly interconnected._