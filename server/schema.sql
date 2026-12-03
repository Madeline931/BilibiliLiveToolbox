PRAGMA journal_mode = WAL;
PRAGMA synchronous = NORMAL;
PRAGMA busy_timeout = 5000;

CREATE TABLE IF NOT EXISTS scenes (
  id TEXT PRIMARY KEY, room TEXT NOT NULL, startedAt INTEGER NOT NULL,
  lastLiveAt INTEGER NOT NULL, endedAt INTEGER NOT NULL, revision INTEGER NOT NULL,
  payload TEXT NOT NULL CHECK(json_valid(payload))
);
CREATE INDEX IF NOT EXISTS scenes_room_start ON scenes(room, startedAt DESC);
CREATE INDEX IF NOT EXISTS scenes_revision ON scenes(revision);

CREATE TABLE IF NOT EXISTS chats (
  key TEXT PRIMARY KEY, room TEXT NOT NULL, sceneId TEXT NOT NULL, time INTEGER NOT NULL,
  uid TEXT NOT NULL, user TEXT NOT NULL, text TEXT NOT NULL, guardLevel INTEGER NOT NULL,
  payload TEXT NOT NULL CHECK(json_valid(payload))
);
CREATE INDEX IF NOT EXISTS chats_room_time ON chats(room, time, key);
CREATE INDEX IF NOT EXISTS chats_room_scene_time ON chats(room, sceneId, time, key);
CREATE INDEX IF NOT EXISTS chats_room_text_time ON chats(room,text,time);
CREATE TABLE IF NOT EXISTS chat_aliases (alias TEXT PRIMARY KEY, canonical TEXT NOT NULL);
CREATE INDEX IF NOT EXISTS chat_aliases_target ON chat_aliases(canonical);
CREATE TABLE IF NOT EXISTS anchor_history (room TEXT PRIMARY KEY, uid TEXT NOT NULL DEFAULT '', anchorName TEXT NOT NULL DEFAULT '', lastUsedAt INTEGER NOT NULL);
CREATE INDEX IF NOT EXISTS anchor_history_uid ON anchor_history(uid);
CREATE TABLE IF NOT EXISTS anchor_uid_history (uid TEXT PRIMARY KEY, anchorName TEXT NOT NULL DEFAULT '', lastUsedAt INTEGER NOT NULL);
CREATE INDEX IF NOT EXISTS chats_room_uid_time ON chats(room, uid, time, key);

CREATE TABLE IF NOT EXISTS records (
  key TEXT PRIMARY KEY, room TEXT NOT NULL, sceneId TEXT NOT NULL, time INTEGER NOT NULL,
  uid TEXT NOT NULL, user TEXT NOT NULL, text TEXT NOT NULL, kind TEXT NOT NULL,
  price REAL, guardLevel INTEGER NOT NULL, payload TEXT NOT NULL CHECK(json_valid(payload))
);
CREATE INDEX IF NOT EXISTS records_room_time ON records(room, time, key);
CREATE INDEX IF NOT EXISTS records_room_scene_time ON records(room, sceneId, time, key);
CREATE INDEX IF NOT EXISTS records_room_uid_time ON records(room, uid, time, key);
CREATE INDEX IF NOT EXISTS records_room_kind_time ON records(room, kind, time, key);
CREATE INDEX IF NOT EXISTS records_combo ON records(room, json_extract(payload,'$.comboId')) WHERE kind='gift';

CREATE TABLE IF NOT EXISTS settings (
  key TEXT PRIMARY KEY, value TEXT NOT NULL CHECK(json_valid(value)), updatedAt INTEGER NOT NULL,
  author TEXT NOT NULL, revision INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS settings_revision ON settings(revision);
CREATE TABLE IF NOT EXISTS custom_dict (
  key TEXT PRIMARY KEY, value TEXT NOT NULL CHECK(json_valid(value)), updatedAt INTEGER NOT NULL,
  author TEXT NOT NULL, revision INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS dict_revision ON custom_dict(revision);
CREATE TABLE IF NOT EXISTS monitored_rooms (
  room TEXT PRIMARY KEY, entered TEXT NOT NULL, enabled INTEGER NOT NULL CHECK(enabled IN (0,1)),
  anchorName TEXT NOT NULL DEFAULT '', title TEXT NOT NULL DEFAULT '', addedAt INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS room_aliases (alias TEXT PRIMARY KEY, room TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS metadata (key TEXT PRIMARY KEY, value TEXT NOT NULL);
INSERT OR IGNORE INTO metadata(key, value) VALUES ('revision','0');
