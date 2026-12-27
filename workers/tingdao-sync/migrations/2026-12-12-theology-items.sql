-- D-316 神学学习进度上云（只新增表，不动已有表）
CREATE TABLE IF NOT EXISTS theology_items (
  user_id TEXT NOT NULL,
  k TEXT NOT NULL,
  v TEXT NOT NULL DEFAULT '',
  updated_at INTEGER NOT NULL,
  PRIMARY KEY (user_id, k)
);
CREATE INDEX IF NOT EXISTS idx_theology_user_updated ON theology_items(user_id, updated_at);
