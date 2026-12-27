-- 听到（Tingdao）Cloudflare D1 数据库 Schema（对标 JoshBox SyncWorker + 行级增量同步 + 听友动态流）

CREATE TABLE IF NOT EXISTS otp_codes (
  email TEXT PRIMARY KEY,
  code_hash TEXT NOT NULL,
  expires_at INTEGER NOT NULL,
  attempts INTEGER NOT NULL DEFAULT 0,
  created_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS users (
  id TEXT PRIMARY KEY,
  email TEXT UNIQUE,
  apple_sub TEXT UNIQUE,
  nick TEXT,
  created_at INTEGER NOT NULL,
  last_seen_at INTEGER NOT NULL
);

CREATE UNIQUE INDEX IF NOT EXISTS idx_users_nick_lower ON users(lower(nick)) WHERE nick IS NOT NULL AND nick <> '';

CREATE TABLE IF NOT EXISTS sessions (
  token_hash TEXT PRIMARY KEY,
  user_id TEXT NOT NULL,
  device_id TEXT NOT NULL DEFAULT '',
  platform TEXT NOT NULL DEFAULT 'web',
  created_at INTEGER NOT NULL,
  last_seen_at INTEGER NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_sessions_user ON sessions(user_id);

CREATE TABLE IF NOT EXISTS lesson_progress (
  user_id TEXT NOT NULL,
  lesson_id TEXT NOT NULL,
  pos_sec REAL NOT NULL DEFAULT 0,
  duration_sec REAL NOT NULL DEFAULT 0,
  completed INTEGER NOT NULL DEFAULT 0,
  completed_at INTEGER,
  updated_at INTEGER NOT NULL,
  PRIMARY KEY (user_id, lesson_id)
);

CREATE INDEX IF NOT EXISTS idx_progress_user_updated ON lesson_progress(user_id, updated_at);

CREATE TABLE IF NOT EXISTS favorites (
  user_id TEXT NOT NULL,
  lesson_id TEXT NOT NULL,
  t_sec REAL,
  removed INTEGER NOT NULL DEFAULT 0,
  updated_at INTEGER NOT NULL,
  PRIMARY KEY (user_id, lesson_id)
);

CREATE INDEX IF NOT EXISTS idx_favorites_lesson ON favorites(lesson_id) WHERE removed = 0;

CREATE TABLE IF NOT EXISTS sentence_marks (
  user_id TEXT NOT NULL,
  lesson_id TEXT NOT NULL,
  mark_key TEXT NOT NULL,
  s_sec REAL NOT NULL DEFAULT 0,
  sent_idx INTEGER NOT NULL DEFAULT 0,
  quote TEXT NOT NULL DEFAULT '',
  removed INTEGER NOT NULL DEFAULT 0,
  updated_at INTEGER NOT NULL,
  PRIMARY KEY (user_id, lesson_id, mark_key)
);

CREATE TABLE IF NOT EXISTS notes (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL,
  lesson_id TEXT NOT NULL,
  time_sec REAL NOT NULL DEFAULT 0,
  text_body TEXT NOT NULL DEFAULT '',
  created_at INTEGER NOT NULL,
  deleted_at INTEGER,
  updated_at INTEGER NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_notes_user_updated ON notes(user_id, updated_at);

CREATE TABLE IF NOT EXISTS likes (
  user_id TEXT NOT NULL,
  lesson_id TEXT NOT NULL,
  created_at INTEGER NOT NULL,
  PRIMARY KEY (user_id, lesson_id)
);

CREATE INDEX IF NOT EXISTS idx_likes_lesson ON likes(lesson_id, created_at DESC);

CREATE TABLE IF NOT EXISTS daily_plays (
  lesson_id TEXT NOT NULL,
  day TEXT NOT NULL,
  plays INTEGER NOT NULL DEFAULT 1,
  last_at INTEGER NOT NULL,
  PRIMARY KEY (lesson_id, day)
);

CREATE INDEX IF NOT EXISTS idx_daily_plays_day ON daily_plays(day);

CREATE TABLE IF NOT EXISTS daily_visits (
  day TEXT NOT NULL,
  device_id TEXT NOT NULL,
  platform TEXT NOT NULL DEFAULT 'web',
  PRIMARY KEY (day, device_id)
);

CREATE TABLE IF NOT EXISTS topic_clicks (
  word TEXT PRIMARY KEY,
  clicks INTEGER NOT NULL DEFAULT 1,
  updated_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS transcript_edits (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  lesson_id TEXT NOT NULL,
  tkey TEXT NOT NULL,
  s_sec REAL NOT NULL,
  was_text TEXT NOT NULL,
  body_text TEXT NOT NULL,
  version INTEGER NOT NULL DEFAULT 1,
  user_id TEXT,
  editor_name TEXT NOT NULL DEFAULT '',
  platform TEXT NOT NULL DEFAULT 'web',
  created_at INTEGER NOT NULL,
  reverted_at INTEGER,
  reverted_by TEXT,
  reviewed_at INTEGER
);

CREATE INDEX IF NOT EXISTS idx_tedits_lesson ON transcript_edits(lesson_id, s_sec, version);
CREATE INDEX IF NOT EXISTS idx_tedits_created ON transcript_edits(created_at DESC);

CREATE TABLE IF NOT EXISTS spot_feedback (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id TEXT,
  email TEXT,
  lesson_id TEXT NOT NULL,
  kind TEXT NOT NULL,
  body_text TEXT NOT NULL DEFAULT '',
  at_sec REAL,
  tkey TEXT,
  seg_s REAL,
  quote TEXT,
  platform TEXT NOT NULL DEFAULT 'web',
  app_version TEXT,
  status TEXT NOT NULL DEFAULT 'new',
  admin_note TEXT,
  created_at INTEGER NOT NULL,
  resolved_at INTEGER
);

CREATE INDEX IF NOT EXISTS idx_feedback_status ON spot_feedback(status, created_at DESC);

CREATE TABLE IF NOT EXISTS push_subs (
  endpoint TEXT PRIMARY KEY,
  p256dh TEXT NOT NULL,
  auth TEXT NOT NULL,
  tz_offset INTEGER NOT NULL DEFAULT 0,
  last_sent_day TEXT,
  fail_count INTEGER NOT NULL DEFAULT 0,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS activity_events (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  kind TEXT NOT NULL,
  lesson_id TEXT,
  at_sec REAL,
  quote TEXT,
  actor_nick TEXT,
  created_at INTEGER NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_activity_created ON activity_events(created_at DESC);

-- 开放式 MCP 两阶段确认收件箱（外部 AI 写意图严禁直写 notes / transcript_edits，须经端内用户 1 秒拍板后入库）
CREATE TABLE IF NOT EXISTS mcp_proposals (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL,
  tool_name TEXT NOT NULL,
  lesson_id TEXT NOT NULL,
  payload_json TEXT NOT NULL,
  summary TEXT NOT NULL DEFAULT '',
  status TEXT NOT NULL DEFAULT 'pending',
  created_at INTEGER NOT NULL,
  decided_at INTEGER
);

CREATE INDEX IF NOT EXISTS idx_mcp_proposals_user_status ON mcp_proposals(user_id, status, created_at DESC);

-- 个人可吊销 MCP API 密钥（PAT）：让听友无需暴露主登录 Session 即可安全授权 Claude / Cursor / ChatGPT 等外部 AI
CREATE TABLE IF NOT EXISTS mcp_tokens (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL,
  token_hash TEXT UNIQUE NOT NULL,
  token_prefix TEXT NOT NULL DEFAULT '',
  label TEXT NOT NULL DEFAULT '',
  scope TEXT NOT NULL DEFAULT 'propose',
  created_at INTEGER NOT NULL,
  last_used_at INTEGER,
  revoked_at INTEGER
);

CREATE INDEX IF NOT EXISTS idx_mcp_tokens_user ON mcp_tokens(user_id, revoked_at, created_at DESC);

-- 神学页学习进度（D-316，2026-12-12）：一行一项，按 updated_at 后写胜出
--   k = done:<课key>（v 1/0）| quiz:<课key>:<题号>（v 选项序号，空串=清除）| last（v 上次学到的课 JSON）
-- 回滚：DROP TABLE theology_items;（workers/tingdao-sync/migrations/2026-12-12-theology-items.down.sql）
CREATE TABLE IF NOT EXISTS theology_items (
  user_id TEXT NOT NULL,
  k TEXT NOT NULL,
  v TEXT NOT NULL DEFAULT '',
  updated_at INTEGER NOT NULL,
  PRIMARY KEY (user_id, k)
);

CREATE INDEX IF NOT EXISTS idx_theology_user_updated ON theology_items(user_id, updated_at);
