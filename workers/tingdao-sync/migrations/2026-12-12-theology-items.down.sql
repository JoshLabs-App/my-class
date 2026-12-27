-- 回滚 D-316：删掉神学进度表（只影响神学页云端进度，本机进度不受影响）
DROP INDEX IF EXISTS idx_theology_user_updated;
DROP TABLE IF EXISTS theology_items;
