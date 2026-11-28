-- The Bulletin item each alert became. Finnamon's alerts.sent_at and telegram_* record Telegram delivery; Star Quest
-- sets sent_at too (it means "delivered") and keeps its Bulletin link here.
CREATE TABLE IF NOT EXISTS sq_alert_posts (
  alert_id    INTEGER PRIMARY KEY,             -- alerts.id
  bulletin_id TEXT NOT NULL,
  route       TEXT NOT NULL CHECK (route IN ('note','question')),
  posted_at   TEXT NOT NULL DEFAULT (datetime('now','localtime'))
);
-- Only alerts newer than this id reach the Bulletin, so a Finnamon database's years of alerts are never re-posted.
-- On a fresh store it is 0; on one that already holds alerts, its newest.
INSERT OR IGNORE INTO state (key, value) SELECT 'sq_alerts_from', CAST(COALESCE(MAX(id), 0) AS TEXT) FROM alerts;
