-- PitTool D1 schema (Cloudflare Worker backend). Mirrors the SQLite tables of server.py
-- for the features that need persistence: player cache, item tracking, snapshots, presence.

CREATE TABLE IF NOT EXISTS players (
  uuid TEXT PRIMARY KEY,
  name TEXT,
  name_lower TEXT,
  data TEXT NOT NULL,
  updated_at INTEGER NOT NULL,
  is_demo INTEGER NOT NULL DEFAULT 0
);
CREATE INDEX IF NOT EXISTS idx_players_name_lower ON players(name_lower);

CREATE TABLE IF NOT EXISTS items (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  uuid TEXT NOT NULL,
  player_name TEXT,
  location TEXT,
  item_id INTEGER,
  meta TEXT,
  name TEXT,
  lore TEXT,
  enchants TEXT,
  nonce TEXT,
  item_key TEXT,
  updated_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_items_uuid ON items(uuid);
CREATE INDEX IF NOT EXISTS idx_items_key ON items(item_key);

CREATE TABLE IF NOT EXISTS snapshots (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  uuid TEXT NOT NULL,
  ts INTEGER NOT NULL,
  data TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_snapshots_uuid ON snapshots(uuid);

-- Quakecraft (Hypixel game QUAKECRAFT) stat snapshots: every lookup of /api/quake/<player>
-- stores one row so all Quakecraft stats can be tracked over time (deltas, charts).
CREATE TABLE IF NOT EXISTS quake_snapshots (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  uuid TEXT NOT NULL,
  name TEXT,
  ts INTEGER NOT NULL,
  data TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_quake_snapshots_uuid ON quake_snapshots(uuid);
CREATE INDEX IF NOT EXISTS idx_quake_snapshots_ts ON quake_snapshots(ts);

-- Generic Hypixel game snapshots (all games keyless via Crafty.gg, plus network stats).
CREATE TABLE IF NOT EXISTS game_snapshots (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  game TEXT NOT NULL,
  uuid TEXT NOT NULL,
  name TEXT,
  ts INTEGER NOT NULL,
  data TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_game_snapshots_game_uuid ON game_snapshots(game, uuid);
CREATE INDEX IF NOT EXISTS idx_game_snapshots_ts ON game_snapshots(ts);

CREATE TABLE IF NOT EXISTS item_events (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  nonce TEXT NOT NULL,
  ts INTEGER NOT NULL,
  last_seen_ts INTEGER,
  event TEXT NOT NULL,
  uuid TEXT,
  player_name TEXT,
  prev_uuid TEXT,
  prev_player_name TEXT,
  state TEXT,
  prev_state TEXT,
  state_hash TEXT
);
CREATE INDEX IF NOT EXISTS idx_item_events_nonce ON item_events(nonce);
CREATE INDEX IF NOT EXISTS idx_item_events_uuid ON item_events(uuid);
CREATE INDEX IF NOT EXISTS idx_item_events_ts ON item_events(ts);

CREATE TABLE IF NOT EXISTS presence_sessions (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  uuid TEXT NOT NULL,
  start_ts INTEGER NOT NULL,
  end_ts INTEGER,
  last_seen_ts INTEGER,
  source TEXT
);
CREATE INDEX IF NOT EXISTS idx_presence_sessions_uuid ON presence_sessions(uuid);

CREATE TABLE IF NOT EXISTS presence_state (
  uuid TEXT PRIMARY KEY,
  online INTEGER NOT NULL DEFAULT 0,
  last_checked INTEGER,
  last_online_ts INTEGER,
  last_logout_ts INTEGER
);

-- Cached PitPanda global leaderboard pages (100 rows each), key = "<stat>:<page>".
-- Fresh for 6 hours; stale copies (up to 14 days) are served if PitPanda rate-limits (429).
CREATE TABLE IF NOT EXISTS lb_cache (
  key TEXT PRIMARY KEY,
  ts INTEGER NOT NULL,
  data TEXT NOT NULL
);
