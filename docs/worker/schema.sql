-- MogHub database (Cloudflare D1). Safe to run more than once.

CREATE TABLE IF NOT EXISTS users (
  id            INTEGER PRIMARY KEY AUTOINCREMENT,
  name          TEXT    NOT NULL UNIQUE COLLATE NOCASE,
  salt          TEXT    NOT NULL,
  pass_hash     TEXT    NOT NULL,
  listed        INTEGER NOT NULL DEFAULT 0,   -- 0 = spectator, 1 = on the leaderboard
  banned        INTEGER NOT NULL DEFAULT 0,
  votes         INTEGER NOT NULL DEFAULT 0,
  photo         BLOB,
  photo_key     TEXT    UNIQUE,
  last_vote     INTEGER NOT NULL DEFAULT 0,
  created       INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS sessions (
  token_hash    TEXT    PRIMARY KEY,
  user_id       INTEGER NOT NULL,
  expires       INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS votes (
  id            INTEGER PRIMARY KEY AUTOINCREMENT,
  target_id     INTEGER NOT NULL,
  ip_hash       TEXT,                         -- only for votes without an account, wiped daily
  at            INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS reports (
  id            INTEGER PRIMARY KEY AUTOINCREMENT,
  target_id     INTEGER NOT NULL,
  reason        TEXT    NOT NULL,
  at            INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS poll_votes (
  id            INTEGER PRIMARY KEY AUTOINCREMENT,
  poll          TEXT    NOT NULL,
  user_id       INTEGER,
  device        TEXT    NOT NULL,             -- random id made by the browser
  ip_hash       TEXT,                         -- wiped daily
  choice        TEXT    NOT NULL,
  at            INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS rsvps (            -- "I'll be there" headcount before the launch
  device        TEXT    PRIMARY KEY,          -- random id made by the browser
  ip_hash       TEXT,                         -- wiped daily
  at            INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS hits (             -- used to slow down abuse
  id            INTEGER PRIMARY KEY AUTOINCREMENT,
  bucket        TEXT    NOT NULL,
  at            INTEGER NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_users_board   ON users (listed, banned, votes DESC);
CREATE INDEX IF NOT EXISTS idx_votes_target  ON votes (target_id, at);
CREATE INDEX IF NOT EXISTS idx_votes_ip      ON votes (ip_hash, at);
CREATE INDEX IF NOT EXISTS idx_sessions_user ON sessions (user_id);
CREATE INDEX IF NOT EXISTS idx_hits          ON hits (bucket, at);
CREATE INDEX IF NOT EXISTS idx_poll          ON poll_votes (poll, device);
