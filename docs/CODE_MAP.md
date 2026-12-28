# 听到（Tingdao / 03听到）全局代码导航地图（自动生成）

> 由 `scripts/gen-code-map.mjs` 自动扫描生成（运行 `npm run map` 秒级刷新；每次 `git commit` 自动对齐，CI `--check` 强校验）。
> **AI 使用铁律**：先查本表定位文件与符号名，再用 `rg -n 符号名` 取行号分段精读（本表不写行数 / 行号，免得每次编辑都出改动），严禁盲搜或整读大文件。拆巨石单向依赖契约见 `docs/ARCHITECTURE.md`。

---

## 1. 核心业务域直达路由表

| 业务域 | Web 前端（`src/*`） | 边缘同步 / 原生端（`workers/*` · `ios/*` · `android/*`） | 验证门禁 |
| :--- | :--- | :--- | :--- |
| **3-Tab 视图与路由总线（听道 · 书卷 · 我的）** | `src/app.ts` · `src/pages-main.ts` · `src/pages-detail.ts` · `src/actions.ts` · `src/runtime.ts` · `src/ui-kit.ts` | iOS：`ios/Tingdao/Screens/*`<br>Android：`android/.../ui/HomeBooks.kt` · `App.kt` | `SKIP_UPDATE=1 npm run build`<br>`npm run check:web` |
| **音频状态机 · 迷你条 · 播放页 · 文字版跟读** | `src/audio-fsm.ts` · `src/sheets-and-player.ts` · `src/transcript.ts` | iOS：`ios/Tingdao/Model/Player.swift` · `Screens/Transcript.swift`<br>Android：`Player.kt` · `PlayerScreen.kt` · `Transcript.kt` | `npm test`<br>iOS `PlayerRecoveryTests` |
| **v2 离线目录 · 简繁搜索 · 短链解析** | `src/catalog.ts` · `src/endpoints.ts` · `src/types.ts` | 离线编译真源：`../配音室`<br>Pages 短链/OG：`functions/index.js` · `functions/[[path]].js` | `tests/web-regressions.test.mjs` |
| **移动端二维码分享图 & 16 讲员台前封面** | `src/share-card.ts` · `src/qr.ts`（独立懒加载包 `dist/app/share-card.js`） | 讲员底图：`public/covers/speakers/*.jpg`<br>派博头像：`public/avatars/piper-v3.webp` | `tests/share-card.test.mjs` |
| **行级 LWW 云同步 · OTP/OAuth · 听友动态流** | `src/store.ts` · `src/sync.ts` · `src/feeds.ts` | 同源代理：`functions/api/[[route]].js`<br>D1 核心：`workers/tingdao-sync/src/core.js`（`schema.sql`） | `tests/sync-worker.test.mjs` |
| **独立专题子站（MEN · 弟兄生活小组 · 圣经男性人物志 · 圣经女性人物志 · 姊妹生活小组 · 方法论页 · JOHN · 建立坚固的家）** | `MEN/app.js` · `MEN-LIFE/app.js` · `MEN-PORTRAITS/app.js` · `WOMEN-V2/app.js` · `WOMEN-V4/app.js` · `METHODOLOGY/app.js` · `JOHN/*` · `public/strong-home/app.js` | R2 视频鉴权：`workers/men-video/worker.js` | `SKIP_UPDATE=1 npm run build` |

---

## 2. Web 前端模块清单（`src/*`，共 45 个文件）

| 文件路径 | 核心导出 / 职责摘要 |
| :--- | :--- |
| `src/actions.ts` | `bindGlobalActions` |
| `src/ai-connect.ts` | `generateNicknames`, `handleAiDeepLinkAndWebMcp`, `registerWebMcp`, `openAiConnectSheet` |
| `src/app-update.ts` | `IOS_BUNDLE_ID`, `IOS_APP_ID`, `IOS_STORE_URL`, `StoreInfo`, `compareSemver`, `fetchStoreVersion`, `PackState` 等 11 项 |
| `src/app.ts` | 听到（Tingdao）v2 顶层组装入口：路由渲染调度、生命周期接线与 0ms 缓存冷启动 |
| `src/audio-fsm.ts` | `RATES`, `AudioFsmState`, `fullLessonTitle`, `lessonArtwork`, `AudioEngine` |
| `src/bible-books.ts` | `canonIdsOf`, `groupByCanon`, `chaptersWithLessons`, `speakerCounts` |
| `src/bible-catalog-host.ts` | `syncBibleCatalog` |
| `src/boot-guard.ts` | `handleRuntimeFailure`, `installBootGuard`, `markBootHealthy`, `resetBootGuardForTest` |
| `src/catalog-io.ts` | `sha256Hex`, `idbRead`, `idbReadRaw`, `idbWriteRaw`, `idbWrite`, `timeoutSig`, `decodeAndVerifyBuf` 等 8 项 |
| `src/catalog.ts` | `hans`, `canonicalSpeaker`, `spName`, `speakerCoverSlug`, `PROD_ORIGIN`, `avatarSlugFor`, `hashKey` 等 8 项 |
| `src/email-login.ts` | `pendingEmailLogin`, `beginEmailLogin`, `resumeEmailLogin`, `restoreLoginSheet`, `canUseAskbibleLogin`, `openAskbibleLogin` |
| `src/endpoints.ts` | `ENDPOINTS`, `appAssetPath`, `absAudio`, `lessonAudio`, `absMedia`, `refreshEndpoints` |
| `src/feeds.ts` | `onFeedRequireLogin`, `hotCache`, `likesCache`, `likeLabel`, `renderActivitySection`, `isAdminSession`, `renderAdminStrip` 等 11 项 |
| `src/library-compare.ts` | `hasCompare`, `primeCompare`, `compareEntryRow`, `compareIndexRow`, `pageCompare` |
| `src/library-guides.ts` | `weekIndex`, `homeWeeklySection`, `PATHS_COUNT_HINT`, `PATHS_COUNT`, `pathsForTopicSection`, `pathsIndexHtml`, `pathHtml` 等 8 项 |
| `src/library-related.ts` | `shardOf`, `relatedSermonsSection`, `lessonRelatedSection`, `TopicGraph`, `topicGraph`, `topicRelatedSection` |
| `src/library-voices.ts` | `chapterVoicesSection`, `pageVoices` |
| `src/native-bridge.ts` | `NativeEndpoints`, `NativeAuthSession`, `NativeMediaStatePayload`, `TingdaoNativeHost`, `getNativeHost`, `isNativeShell`, `notifyBootHealthy` 等 21 项 |
| `src/offline.ts` | `OFFLINE_CACHE`, `OFFLINE_INDEX_KEY`, `OfflineEntry`, `DownloadTaskOpts`, `makeOfflineKey`, `readOfflineIndex`, `writeOfflineIndex` 等 17 项 |
| `src/pages-detail.ts` | `pageBook`, `pageSpeaker`, `pageLesson`, `pageFavorites`, `pageNotes`, `pageHistory`, `pageAlbums` 等 15 项 |
| `src/pages-main.ts` | `navLarge`, `navInline`, `speakerRows`, `speakerHref`, `lessonRow`, `doneInSeries`, `doneInBook` 等 25 项 |
| `src/qr.ts` | `QrCode`, `qrCapacity`, `encodeQr` |
| `src/runtime.ts` | `APP_SEMVER`, `BUILD_HASH`, `catalog`, `store`, `sync`, `player`, `ui` 等 36 项 |
| `src/share-card.ts` | `ShareInput`, `Track`, `isOverseas`, `buildTracks`, `defaultTrackIndex`, `mountShare` |
| `src/share-text.ts` | `shareText`, `AUDIO_HOST`, `cleanAudioUrl` |
| `src/shared/bible-catalog/bible-catalog-data.ts` | `BIBLE_CATALOG_SECTIONS` |
| `src/shared/bible-catalog/bible-catalog-labels.ts` | `bibleCatalogLabels` |
| `src/shared/bible-catalog/bible-catalog.ts` | `BibleCatalogBook`, `BibleCatalogLink`, `BibleCatalogSection`, `BibleCatalogLabels`, `BibleCatalogOptions`, `BibleCatalogHandle`, `continueChapter` 等 8 项 |
| `src/shared/email-login/email-login.ts` | `PendingEmailLogin`, `EmailLinkPoll`, `EmailLoginWatch`, `EmailLoginWait`, `createEmailLoginWait`, `askbibleHandoffUrl`, `readAuthReturn` |
| `src/sheets-and-player.ts` | `altSwitchHtml`, `openSheet`, `closeSheet`, `openLoginSheet`, `namePicker`, `openNameSheet`, `renderNameSheet` 等 16 项 |
| `src/shell-tabs.ts` | `ShellTabSlot`, `ShellTabsConfig`, `validateShellTabs`, `renderShellTabs`, `loadAndApplyShellTabs` |
| `src/store.ts` | `STUDY_KEY`, `CURRENT_KEY`, `LAST_SNAP_KEY`, `SYNC_CURSOR_KEY`, `HOT_POS_KEY`, `canonLessonId`, `readLocal` 等 17 项 |
| `src/sync.ts` | `AuthUser`, `SyncClient`, `generateNicknames` |
| `src/text-sermon.ts` | `textChapterIndex`, `pageTextChapter`, `textSermonChapters`, `textSermonSection`, `pageTextSermon`, `pageTopics`, `pageTopic` 等 8 项 |
| `src/theme-palette.ts` | `THEME_META_COLORS`, `LIGHT_THEME_TOKENS`, `DARK_THEME_TOKENS`, `PALETTE_OVERRIDES`, `SHARE_POSTER_PALETTE` |
| `src/theology-controversy.ts` | `ControversyStance`, `setControversyKey`, `ensureControversy`, `controversyFor`, `controversyEntry`, `controversyNote`, `pageControversy` |
| `src/theology-gate.ts` | `contestedVisible` |
| `src/theology-progress.ts` | `THEOLOGY_KEY`, `THEOLOGY_ORIGIN`, `TheologyLast`, `TheologySyncItem`, `theologyState`, `setTheologyLast`, `toggleTheologyDone` 等 12 项 |
| `src/theology.ts` | `pageTheology`, `bindTheologyActions` |
| `src/topic-links.ts` | `TopicInfo`, `topicList`, `topicsFailed`, `topicOpen`, `topicsByHeat`, `topicCount`, `topicChip` 等 15 项 |
| `src/transcript-ui.ts` | `barHtml`, `renderTranscript`, `syncActive`, `markAt`, `bindTranscriptLongPress`, `submitFix`, `reportAt` |
| `src/transcript.ts` | `esc`, `clock`, `splitSentences`, `copyToClipboard`, `renderSourceNote`, `SegItem`, `TranscriptController` |
| `src/transport.ts` | `TransportStyle`, `TransportOpts`, `transportHtml` |
| `src/types.ts` | `AudioAlt`, `SourceOrgInfo`, `LessonSourceResolved`, `LessonGuideInfo`, `LessonItem`, `SeriesItem`, `BookItem` 等 15 项 |
| `src/ui-kit.ts` | `SPEAKER_KEY`, `SPEAKER_LANG_KEY`, `CATEGORY_KEY`, `BROWSE_KEY`, `BOOKTAB_KEY`, `THEME_KEY`, `PALETTE_KEY` 等 42 项 |

---

## 3. >700 行源码符号导航（`rg -n` 直达，严禁整读）

### `src/actions.ts`
- `export function bindGlobalActions`

### `workers/tingdao-sync/src/mcp-core.js`
- `export const MCP_PROTOCOL_VERSION`
- `export const MCP_SERVER_INFO`
- `function defaultLoadCatalog`
- `function absAudioUrl`
- `function extractTranscriptKey`
- `function lessonCanonicalUrl`
- `function flattenCatalog`
- `function findLessonInFlat`
- `function parseScriptureRef`
- `function defaultLoadTranscript`
- `export function executeMcpRpc`
- `export function handleMcpRequest`

### `src/catalog.ts`
- `const SPEAKER_AVATAR`
- `const SPEAKER_FULL`
- `const HANS_MAP`
- `export const hans`
- `export const canonicalSpeaker`
- `export const spName`
- `export function speakerCoverSlug`
- `export const PROD_ORIGIN`
- `export function avatarSlugFor`
- `export function hashKey`
- `function expandCompactDoc`
- `export class CatalogStore`

### `src/audio-fsm.ts`
- `const ALT_KEY`
- `const LINE_KEY`
- `const RATE_KEY`
- `export const RATES`
- `export type AudioFsmState`
- `function warmIntroFor`
- `function preconnect`
- `export function fullLessonTitle`
- `export function lessonArtwork`
- `export class AudioEngine`

### `MEN/app.js`
- `const LESSON_TOPICS`
- `function renderLessonTopics`
- `const THEME_KEY`
- `const PALETTE_KEY`
- `const COURSE_PALETTE_KEY`
- `const COURSE_DEFAULT_PALETTE`
- `const VALID_PALETTES`
- `const FONT_KEY`
- `const STUDY_KEY`
- `const DONE_LESSONS_KEY`
- `const LAST_LESSON_KEY`
- `const CHECKED_Q_KEY`
- `const NOTES_KEY`
- `const FONT_SCALES`
- `function readJson`
- `function writeJson`
- `function readPrefString`
- `function lessonChaptersCount`
- `function basePalette`
- `function currentPalette`
- `function syncThemeMetaColor`
- `function applyPalette`
- `function currentThemePref`
- `function applyTheme`
- `function currentFontTier`
- `function applyFontTier`
- `function initPreferences`
- `function lessonIndexFromUrl`

### `src/theology.ts`
- `const INDEX_CACHE_KEY`
- `const TAB_KEY`
- `const ROUTE_KEY`
- `const ROUTE_SHORT`
- `const ADMIN_ROUTE`
- `const PASS_KEY`
- `const TM_PAUSED`
- `function getJson`
- `function sxUrl`
- `function isAdmin`
- `function ensureAdminTm`
- `function view`
- `function ensureIndex`
- `function ensureLesson`
- `function ensureTrack`
- `function ensureGuide`
- `function ensureNotes`
- `const ADMIN_NOTE`
- `function lectureItem`
- `function sourceCard`
- `function loadingOr`
- `function continueHero`
- `function courseRow`
- `function routeBody`
- `function selectedRoute`
- `function pageHomeTheology`
- `function pageRoute`
- `function pageCourse`

### `android/app/src/main/java/app/joshlabs/tingdao/ui/HomeBooks.kt`
- `fun HomeScreen`
- `fun AlbumTile`
- `fun AlbumShelf`
- `fun AlbumsSection`
- `fun AlbumGrid`
- `fun AlbumsScreen`
- `fun SpeakersSection`
- `fun spName`
- `fun SpeakerScreen`
- `fun Popular`
- `fun DailyVerseCard`
- `fun Hero`
- `fun ContinueCard`
- `fun ColumnScope`
- `fun BooksScreen`
- `fun Chip`
- `fun shareText`
- `fun LessonShareButton`
- `fun BookScreen`
- `fun ChapterGrid`
- `fun LessonRow`

### `WOMEN-V2/data-ot.js`
- （静态文稿或常量表，按需分段读取）

### `src/app.ts`
- `function loadDetailMod`
- `function loadTheologyMod`
- `function isRootRoute`
- `function scheduleIdle`
- `const NEED_FULL_ROUTES`
- `const DETAIL_ROUTES`
- `function paintView`
- `function render`
- `const SUBSITE_ROUTE_RE`
- `function resolveDeepRoute`
- `function applyDeepLinkParams`
- `function boot`

---

## 4. Cloudflare Pages Functions & Workers & D1 全图

### A. 边缘函数与 Worker 文件清单（`functions/*` · `workers/*`）
| 文件路径 | 关键导出 / 说明 |
| :--- | :--- |
| `functions/[[path]].js` | `onRequestHead`, `onRequestGet` |
| `functions/api/[[route]].js` | `onRequest` |
| `functions/api/app-build.js` | `onRequestOptions`, `onRequestHead`, `onRequestGet` |
| `functions/index.js` | `onRequestOptions`, `onRequestHead`, `onRequestGet`, `preview` |
| `functions/mcp.js` | `onRequest` |
| `functions/v1/app-pack/[[path]].js` | `onRequestGet`, `onRequestHead` |
| `functions/v2/app-pack/[[path]].js` | `onRequestOptions`, `onRequestHead`, `onRequestGet` |
| `workers/tingdao-sync/migrations/2026-12-12-theology-items.down.sql` | 回滚 D-316：删掉神学进度表（只影响神学页云端进度，本机进度不受影响） |
| `workers/tingdao-sync/migrations/2026-12-12-theology-items.sql` | D-316 神学学习进度上云（只新增表，不动已有表） |
| `workers/tingdao-sync/schema.sql` | 听到（Tingdao）Cloudflare D1 数据库 Schema（对标 JoshBox SyncWorker + 行级增量同步 + |
| `workers/tingdao-sync/src/auth-oidc.js` | `sendOtpEmail`, `authenticate`, `issueSessionForUser`, `handleAuthSendCode`, `handleAuthVerifyCode`, `handleAuthLogout`, `handleDeleteAccount` 等 11 项 |
| `workers/tingdao-sync/src/community-admin.js` | `handleGetTranscriptEdits`, `handlePostTranscriptEdits`, `handlePostFeedback`, `handleGetFeedback`, `handleAdminFeedbackSummary`, `handleAdminFeedbackStatus`, `handleAdminTranscriptEdits` 等 9 项 |
| `workers/tingdao-sync/src/core.js` | `canonLessonId`, `dispatchHourlyPush`, `handleApiRequest` |
| `workers/tingdao-sync/src/email-link-confirm-page.js` | `renderEmailLinkConfirmPage` |
| `workers/tingdao-sync/src/email-link-login.js` | `randomToken`, `pickNumbers`, `describeDevice`, `createEmailLink`, `linkInfo`, `confirmLink`, `pollLink` 等 9 项 |
| `workers/tingdao-sync/src/index.js` | export default { |
| `workers/tingdao-sync/src/library-rules.generated.js` | `CHARTER_HASH`, `SYSTEM_PROMPT` |
| `workers/tingdao-sync/src/mcp-admin.js` | `handleMcpProposalsList`, `handleMcpProposalDecide`, `handleMcpTokensList`, `handleMcpTokenCreate`, `handleMcpTokenRevoke` |
| `workers/tingdao-sync/src/mcp-core.js` | `MCP_PROTOCOL_VERSION`, `MCP_SERVER_INFO`, `executeMcpRpc`, `handleMcpRequest` |
| `workers/tingdao-sync/src/mcp-library.js` | `LIBRARY_TOOLS`, `LIBRARY_INSTRUCTIONS`, `libraryOn`, `callLibraryTool` |
| `workers/tingdao-sync/src/mcp-specs.js` | `SITE_ORIGIN`, `AUDIO_ORIGIN`, `CATALOG_URLS`, `catalogCache`, `BOOK_ABBREVS`, `DOMAIN_INDEX`, `TOOL_SPECS` 等 13 项 |
| `workers/tingdao-sync/src/push-vapid.js` | `handlePushSubscribe`, `handlePushUnsubscribe`, `importVapidKey`, `signVapidHeader`, `dispatchHourlyPush` |
| `workers/tingdao-sync/src/shared.js` | `OTP_TTL_MS`, `OTP_COOLDOWN_MS`, `MAX_OTP_ATTEMPTS`, `REMINDER_HOUR`, `PUSH_TTL_SECONDS`, `canonLessonId`, `CORS_HEADERS` 等 17 项 |
| `workers/tingdao-sync/src/sync-lww.js` | `handleSync`, `handleGetActivity`, `handlePlay`, `handleVisit`, `handleLike`, `handleStatsHot`, `handleHomeFeed` 等 11 项 |
| `workers/tingdao-sync/wrangler.jsonc` | "$schema": "https://unpkg.com/wrangler@latest/config-schema.json", |
| `workers/men-video/worker.js` | const AUTH_COOKIE = "men_video_auth"; |
| `workers/men-video/wrangler.toml` | My Class · MEN 课程视频（R2 私有 + 密码鉴权） |

### B. `tingdao-sync` API 路由表（自动扫描 `workers/tingdao-sync/src/core.js`）
- `GET /api/health` → `workers/tingdao-sync/src/core.js`
- `POST /api/auth/send-code` → `workers/tingdao-sync/src/core.js`
- `POST /api/auth/verify-code` → `workers/tingdao-sync/src/core.js`
- `GET /api/auth/confirm` → `workers/tingdao-sync/src/core.js`
- `POST /api/auth/link-info` → `workers/tingdao-sync/src/core.js`
- `POST /api/auth/link-confirm` → `workers/tingdao-sync/src/core.js`
- `POST /api/auth/logout` → `workers/tingdao-sync/src/core.js`
- `DELETE /api/account` → `workers/tingdao-sync/src/core.js`
- `POST /api/nick/check` → `workers/tingdao-sync/src/core.js`
- `POST /api/nick` → `workers/tingdao-sync/src/core.js`
- `POST /api/sync` → `workers/tingdao-sync/src/core.js`
- `GET /api/home-feed` → `workers/tingdao-sync/src/core.js`
- `GET /api/activity` → `workers/tingdao-sync/src/core.js`
- `POST /api/play` → `workers/tingdao-sync/src/core.js`
- `POST /api/visit` → `workers/tingdao-sync/src/core.js`
- `POST /api/like` → `workers/tingdao-sync/src/core.js`
- `GET /api/stats/hot` → `workers/tingdao-sync/src/core.js`
- `GET /api/stats/top-likes` → `workers/tingdao-sync/src/core.js`
- `POST /api/stats/lessons` → `workers/tingdao-sync/src/core.js`
- `GET /api/topics` → `workers/tingdao-sync/src/core.js`
- `POST /api/topics/click` → `workers/tingdao-sync/src/core.js`
- `GET /api/transcript-edits` → `workers/tingdao-sync/src/core.js`
- `POST /api/transcript-edits` → `workers/tingdao-sync/src/core.js`
- `POST /api/feedback` → `workers/tingdao-sync/src/core.js`
- `POST /api/push/subscribe` → `workers/tingdao-sync/src/core.js`
- `POST /api/push/unsubscribe` → `workers/tingdao-sync/src/core.js`
- `GET /api/feedback` → `workers/tingdao-sync/src/core.js`
- `GET /api/admin/feedback-summary` → `workers/tingdao-sync/src/core.js`
- `POST /api/admin/feedback-status` → `workers/tingdao-sync/src/core.js`
- `GET /api/admin/transcript-edits` → `workers/tingdao-sync/src/core.js`
- `POST /api/admin/transcript-edits/revert` → `workers/tingdao-sync/src/core.js`
- `GET /api/admin/stats` → `workers/tingdao-sync/src/core.js`
- `GET /api/.well-known/openai-apps-challenge` → `workers/tingdao-sync/src/core.js`
- `GET /api/mcp/proposals` → `workers/tingdao-sync/src/core.js`
- `POST /api/mcp/proposals/decide` → `workers/tingdao-sync/src/core.js`
- `GET /api/mcp/tokens` → `workers/tingdao-sync/src/core.js`
- `POST /api/mcp/tokens` → `workers/tingdao-sync/src/core.js`
- `DELETE /api/mcp/tokens` → `workers/tingdao-sync/src/core.js`

### C. D1 数据库表结构速查（自动扫描 `workers/tingdao-sync/schema.sql`）
| 表名 | 主键 (PK) | 列摘要 |
| :--- | :--- | :--- |
| `otp_codes` | `email` | `email`, `code_hash`, `expires_at`, `attempts`, `created_at` |
| `users` | `id` | `id`, `email`, `apple_sub`, `nick`, `created_at`, `last_seen_at` |
| `sessions` | `token_hash` | `token_hash`, `user_id`, `device_id`, `platform`, `created_at`, `last_seen_at` |
| `lesson_progress` | `user_id, lesson_id` | `user_id`, `lesson_id`, `pos_sec`, `duration_sec`, `completed`, `completed_at`, `updated_at` |
| `favorites` | `user_id, lesson_id` | `user_id`, `lesson_id`, `t_sec`, `removed`, `updated_at` |
| `sentence_marks` | `user_id, lesson_id, mark_key` | `user_id`, `lesson_id`, `mark_key`, `s_sec`, `sent_idx`, `quote`, `removed` 等 8 列 |
| `notes` | `id` | `id`, `user_id`, `lesson_id`, `time_sec`, `text_body`, `created_at`, `deleted_at` 等 8 列 |
| `likes` | `user_id, lesson_id` | `user_id`, `lesson_id`, `created_at` |
| `daily_plays` | `lesson_id, day` | `lesson_id`, `day`, `plays`, `last_at` |
| `daily_visits` | `day, device_id` | `day`, `device_id`, `platform` |
| `topic_clicks` | `word` | `word`, `clicks`, `updated_at` |
| `transcript_edits` | `id` | `id`, `lesson_id`, `tkey`, `s_sec`, `was_text`, `body_text`, `version` 等 14 列 |
| `spot_feedback` | `id` | `id`, `user_id`, `email`, `lesson_id`, `kind`, `body_text`, `at_sec` 等 16 列 |
| `push_subs` | `endpoint` | `endpoint`, `p256dh`, `auth`, `tz_offset`, `last_sent_day`, `fail_count`, `created_at` 等 8 列 |
| `activity_events` | `id` | `id`, `kind`, `lesson_id`, `at_sec`, `quote`, `actor_nick`, `created_at` |
| `mcp_proposals` | `id` | `id`, `user_id`, `tool_name`, `lesson_id`, `payload_json`, `summary`, `status` 等 9 列 |
| `mcp_tokens` | `id` | `id`, `user_id`, `token_hash`, `token_prefix`, `label`, `scope`, `created_at` 等 9 列 |
| `theology_items` | `user_id, k` | `user_id`, `k`, `v`, `updated_at` |

---

## 5. 原生客户端与回归测试清单

### A. iOS 纯原生 SwiftUI（`ios/Tingdao/*` · `ios/TingdaoTests/*`，共 6 个文件）
| 文件路径 | 核心类型 / 入口 |
| :--- | :--- |
| `ios/Tingdao/App/TingdaoApp.swift` | `struct TingdaoApp` |
| `ios/Tingdao/Shell/AppPackWebView.swift` | `enum ShellColors` · `class AppPackShellController` · `func configureAudioSession` |
| `ios/Tingdao/Shell/SharedSessionBridge.swift` | `enum SharedSessionBridge` |
| `ios/Tingdao/Shell/TingdaoSchemeHandler.swift` | `class TingdaoSchemeHandler` · `func webView` · `func webView` |
| `ios/Tingdao/Theme/Theme.swift` | `enum T` |
| `ios/TingdaoTests/ShellSmokeTests.swift` | `class ShellSmokeTests` · `func testShellConstantsAndProtocol` |

### B. Android 纯原生 Compose（`android/app/src/*`，共 42 个文件）
| 文件路径（相对 `main/java/`） | 核心类型 / 入口 |
| :--- | :--- |
| `…/androidx/compose/material/icons/automirrored/filled/TingdaoIconsSubset.kt` | private var _volumeUp: ImageVector? = null |
| `…/androidx/compose/material/icons/automirrored/outlined/TingdaoIconsSubset.kt` | private var _article: ImageVector? = null |
| `…/androidx/compose/material/icons/filled/TingdaoIconsSubset.kt` | private var _cancel: ImageVector? = null |
| `…/androidx/compose/material/icons/outlined/TingdaoIconsSubset.kt` | private var _article: ImageVector? = null |
| `…/app/joshlabs/tingdao/MainActivity.kt` | `class MainActivity` |
| `…/app/joshlabs/tingdao/PackStore.kt` | `class PackStore` |
| `…/app/joshlabs/tingdao/PackStoreRules.kt` | `object PackStoreRules` |
| `…/app/joshlabs/tingdao/PlaybackService.kt` | `class PlaybackService` |
| `…/app/joshlabs/tingdao/TingdaoApplication.kt` | `class TingdaoApplication` |
| `…/app/joshlabs/tingdao/UpdateChecker.kt` | `object UpdateChecker` |
| `…/app/joshlabs/tingdao/model/Account.kt` | `class Account` |
| `…/app/joshlabs/tingdao/model/DailyVerse.kt` | `class DailyVerse` · `object DailyVerses` |
| `…/app/joshlabs/tingdao/model/Endpoints.kt` | `object Endpoints` |
| `…/app/joshlabs/tingdao/model/Guides.kt` | `class Guide` · `object Guides` |
| `…/app/joshlabs/tingdao/model/Library.kt` | `fun audioStem` · `fun canonLessonId` · `fun splitOldLessonIds` |
| `…/app/joshlabs/tingdao/model/LibraryUpdate.kt` | `object LibraryUpdate` · `object EnglishSermons` · `object Albums` |
| `…/app/joshlabs/tingdao/model/Nickname.kt` | `object Nickname` |
| `…/app/joshlabs/tingdao/model/Player.kt` | `class Player` |
| `…/app/joshlabs/tingdao/model/Sentences.kt` | `fun splitSentences` · `fun isWs` · `fun splitLong` |
| `…/app/joshlabs/tingdao/model/SermonNotes.kt` | `class SermonNote` · `object SermonNotes` |
| `…/app/joshlabs/tingdao/model/ShortIds.kt` | `object ShortIds` |
| `…/app/joshlabs/tingdao/model/Sources.kt` | `class OrigSermon` · `class SourceNotice` · `object Sources` |
| `…/app/joshlabs/tingdao/model/Speakers.kt` | `object Speakers` |
| `…/app/joshlabs/tingdao/model/Store.kt` | `class LessonProgress` · `class Favorite` · `class Mark` |
| `…/app/joshlabs/tingdao/model/Transcripts.kt` | `class TranscriptSeg` · `object Transcripts` |
| `…/app/joshlabs/tingdao/ui/AccountScreens.kt` | `fun AccountSection` · `fun LoginScreen` · `fun Field` |
| `…/app/joshlabs/tingdao/ui/App.kt` | `interface Route` · `fun Route` · `fun decodeRoute` |
| `…/app/joshlabs/tingdao/ui/Components.kt` | `fun speakerAvatarUrl` · `fun SpeakerMark` · `fun WideCover` |
| `…/app/joshlabs/tingdao/ui/Feedback.kt` | `fun FeedbackSheet` · `fun readable` · `fun placeholder` |
| `…/app/joshlabs/tingdao/ui/HomeActivity.kt` | `fun ActivitySection` · `fun AdminStrip` · `fun dayMs` |
| `…/app/joshlabs/tingdao/ui/HomeBooks.kt` | `fun HomeScreen` · `fun AlbumTile` · `fun AlbumShelf` |
| `…/app/joshlabs/tingdao/ui/Hope.kt` | `fun Library` · `fun SundayColumnsCard` · `fun HopeSection` |
| `…/app/joshlabs/tingdao/ui/LessonStudy.kt` | `fun openUrl` · `fun LessonScreen` · `fun RowIcon` |
| `…/app/joshlabs/tingdao/ui/Medals.kt` | `object MedalImage` · `fun savedDisplayName` |
| `…/app/joshlabs/tingdao/ui/NameDialog.kt` | `fun NameDialog` |
| `…/app/joshlabs/tingdao/ui/PlayerScreen.kt` | `fun PlayerScreen` · `fun StudyPill` · `fun Modifier` |
| `…/app/joshlabs/tingdao/ui/SermonNotes.kt` | `fun SermonNotesSection` · `fun SermonNotesScreen` · `fun SermonNoteScreen` |
| `…/app/joshlabs/tingdao/ui/SiblingApps.kt` | `class SiblingApp` · `class SiblingAppsCatalog` · `fun SiblingAppsSection` |
| `…/app/joshlabs/tingdao/ui/Theme.kt` | `object T` |
| `…/app/joshlabs/tingdao/ui/Transcript.kt` | `fun TranscriptDialog` · `class TopJump` · `class TranscriptRequest` |
| `…/app/joshlabs/tingdao/ui/Transport.kt` | `fun Transport` · `fun SkipIcon` · `fun Pill` |
| `android/app/src/test/java/app/joshlabs/tingdao/PackStoreRulesTest.kt` | `class PackStoreRulesTest` |

### C. 自动化测试套件（`tests/*`，共 23 个文件）
| 测试文件 | 覆盖范围 |
| :--- | :--- |
| `tests/app-update.test.mjs` | const base = { webVersion: '2.0.8', packId: 'abc123', packState: 'la |
| `tests/bible-books.test.mjs` | 书卷页共用圣经目录（D-525）：听到的每个旧约 / 新约书卷都要归得进 66 卷，有课的章要点得到 |
| `tests/email-login.test.mjs` | 点了邮件确认就一定登得进去（看到 O-63）：重载接着等、服务器一时出错不算失效、安卓借寻到登录的票据直接兑换 |
| `tests/immortal-shell.test.mjs` | const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url |
| `tests/lesson-map.test.mjs` | 听到课程短号 -> 资源库讲道 id 映射（scripts/library/lesson_map_build.py 生成，workers |
| `tests/library-relations.test.mjs` | 讲道关系图的静态数据门禁（2026-12）：相关讲道分片 / 主题脉络 / 神学主线路径 |
| `tests/library-search.test.mjs` | 神学资源库检索核心：用本地导出的 D1 形状库（讲道语料库/work/export/library-d1.sqlite）跑；没有就跳过。 |
| `tests/library-suggest.test.mjs` | 搜索框模糊匹配（workers/tingdao-library/src/suggest.js）：简繁、错字、经文写法、筛选 |
| `tests/mcp-and-pack.test.mjs` | executeMcpRpc, |
| `tests/not-fewer-lessons.test.mjs` | 60 卷 × 20 课，够过「线上课表太小就停」的保护 |
| `tests/publish-scope.test.mjs` | 发布按影响范围（scripts/publish-scope.mjs）：默认全量；开了范围模式也只能省「只在受影响时才跑」的几项；判断不了 |
| `tests/release-gates.test.mjs` | 发布门禁不许悄悄跳过（2026-12-23）：工具不在本机 = 失败并写明缺什么；单元测试必须在本机发布的必经之路上。 |
| `tests/safe-area-gate.test.mjs` | 安全区（刘海 / 灵动岛）门禁 · 移植自 01TovCore v2 safe-area-gate（D-535） |
| `tests/share-card.test.mjs` | const lesson = (o = {}) => ({ title: 't', audioUrl: '', ...o }); |
| `tests/sso-session.test.mjs` | test('本地邮件登录的会话不被通行证 revoked 清掉，通行证会话才清（D-363）', async () => { |
| `tests/sync-worker.test.mjs` | const __dirname = path.dirname(fileURLToPath(import.meta.url)); |
| `tests/test_piper_audio_delivery.py` | """Delivery may resume after a lost response, without re-uploading g |
| `tests/test_piper_claude_usage.py` | from pathlib import Path |
| `tests/test_piper_corpus_report.py` | """Prevent partial or stale Piper translations being reported as ful |
| `tests/test_piper_local_tts.py` | """Protect against the observed split Bible reference and stale audi |
| `tests/test_piper_publish_ready.py` | from pathlib import Path |
| `tests/value-features.test.mjs` | 听到资源库四个新功能的数据与门禁（2026-12）：各讲员怎么讲 / 立场对照（仅管理员）/ 每周导读 / 学习路径 |
| `tests/web-regressions.test.mjs` | OFFLINE_CACHE, |
