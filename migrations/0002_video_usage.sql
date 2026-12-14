-- Track cumulative free video generation time per account.
CREATE TABLE IF NOT EXISTS video_usage (
  user_id TEXT PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  free_seconds_used INTEGER NOT NULL DEFAULT 0 CHECK (free_seconds_used >= 0 AND free_seconds_used <= 30),
  updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);
