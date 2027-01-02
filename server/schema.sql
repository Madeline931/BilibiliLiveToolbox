PRAGMA journal_mode = WAL;
PRAGMA synchronous = NORMAL;
PRAGMA busy_timeout = 5000;
PRAGMA cache_size = -32768;
PRAGMA temp_store = MEMORY;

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
CREATE INDEX IF NOT EXISTS chats_uid_time ON chats(uid, time, key);
CREATE INDEX IF NOT EXISTS chats_time_key ON chats(time, key);
CREATE INDEX IF NOT EXISTS chats_stats_idx ON chats(room, sceneId, guardLevel, uid, user, time);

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
CREATE INDEX IF NOT EXISTS records_uid_time ON records(uid, time, key);
CREATE INDEX IF NOT EXISTS records_time_key ON records(time, key);
CREATE INDEX IF NOT EXISTS records_stats_idx ON records(room, sceneId, kind, price, time);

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
  anchorName TEXT NOT NULL DEFAULT '', title TEXT NOT NULL DEFAULT '', addedAt INTEGER NOT NULL, uid TEXT NOT NULL DEFAULT '',
  groupName TEXT NOT NULL DEFAULT '', sortOrder INTEGER NOT NULL DEFAULT 0,
  pinned INTEGER NOT NULL DEFAULT 0 CHECK(pinned IN (0,1)),
  notifyMuted INTEGER NOT NULL DEFAULT 0 CHECK(notifyMuted IN (0,1))
);
CREATE TABLE IF NOT EXISTS room_aliases (alias TEXT PRIMARY KEY, room TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS metadata (key TEXT PRIMARY KEY, value TEXT NOT NULL);
INSERT OR IGNORE INTO metadata(key, value) VALUES ('revision','0');
CREATE TABLE IF NOT EXISTS deletions (
 id TEXT PRIMARY KEY, scope TEXT NOT NULL CHECK(scope IN ('chat','record','scene')), room TEXT NOT NULL,
 sceneId TEXT NOT NULL, kind TEXT NOT NULL CHECK(kind IN ('all','chat','gifts','sc')), targetKey TEXT NOT NULL DEFAULT '',
 cutoffTime INTEGER NOT NULL, deletedAt INTEGER NOT NULL, author TEXT NOT NULL, revision INTEGER NOT NULL,
 rangeFrom INTEGER NOT NULL DEFAULT 0, rangeTo INTEGER NOT NULL DEFAULT 0, details TEXT NOT NULL DEFAULT '{}'
);
CREATE INDEX IF NOT EXISTS deletions_revision ON deletions(revision);
CREATE INDEX IF NOT EXISTS deletions_room_scene ON deletions(room,sceneId);
CREATE INDEX IF NOT EXISTS deletions_target ON deletions(scope,targetKey);
CREATE INDEX IF NOT EXISTS deletions_fingerprint ON deletions(room,scope,cutoffTime);
CREATE TABLE IF NOT EXISTS deletion_keys (scope TEXT NOT NULL,targetKey TEXT NOT NULL,deletionId TEXT NOT NULL,PRIMARY KEY(scope,targetKey));
CREATE INDEX IF NOT EXISTS deletion_keys_id ON deletion_keys(deletionId);

-- Persistent key aliases for merged guard purchase packets (not user deletions).
CREATE TABLE IF NOT EXISTS guard_aliases (alias TEXT PRIMARY KEY, canonical TEXT NOT NULL);
CREATE INDEX IF NOT EXISTS guard_aliases_target ON guard_aliases(canonical);

-- Persistent statistics & rank cache for finished scenes.
CREATE TABLE IF NOT EXISTS scene_cache (
  cacheKey TEXT PRIMARY KEY,
  room TEXT NOT NULL,
  sceneId TEXT NOT NULL,
  dictHash TEXT NOT NULL,
  sceneRev INTEGER NOT NULL,
  cacheVer INTEGER NOT NULL DEFAULT 3,
  dataRev INTEGER NOT NULL DEFAULT 0,
  payload TEXT NOT NULL CHECK(json_valid(payload))
);
CREATE INDEX IF NOT EXISTS scene_cache_room ON scene_cache(room, sceneId);

-- Per-scene event data version (includes 'unassigned' bucket per room).
CREATE TABLE IF NOT EXISTS scene_data_versions (
  room TEXT NOT NULL,
  sceneId TEXT NOT NULL,
  dataRev INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (room, sceneId)
);

-- Desktop-only append-only audit history of meaningful scene lifecycle transitions.
CREATE TABLE IF NOT EXISTS scene_events (
  eventId TEXT PRIMARY KEY,
  sceneId TEXT NOT NULL,
  room TEXT NOT NULL,
  type TEXT NOT NULL,
  reason TEXT NOT NULL DEFAULT '',
  source TEXT NOT NULL DEFAULT '',
  observedAt INTEGER NOT NULL,
  occurredAt INTEGER,
  details TEXT NOT NULL DEFAULT '{}'
);
CREATE TABLE IF NOT EXISTS scene_annotations(
 room TEXT NOT NULL,sceneId TEXT NOT NULL,tags TEXT NOT NULL CHECK(json_valid(tags)),note TEXT NOT NULL,updatedAt INTEGER NOT NULL,PRIMARY KEY(room,sceneId));
CREATE TABLE IF NOT EXISTS scene_bookmarks(
 id TEXT PRIMARY KEY,room TEXT NOT NULL,sceneId TEXT NOT NULL,at INTEGER NOT NULL,label TEXT NOT NULL,category TEXT NOT NULL,note TEXT NOT NULL,createdAt INTEGER NOT NULL,updatedAt INTEGER NOT NULL);
CREATE INDEX IF NOT EXISTS bookmark_scene ON scene_bookmarks(room,sceneId,at);
CREATE TABLE IF NOT EXISTS room_covers (
  room TEXT PRIMARY KEY,
  cover TEXT NOT NULL DEFAULT '',
  updatedAt INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS scene_metrics(
 room TEXT NOT NULL,sceneId TEXT NOT NULL,bucketAt INTEGER NOT NULL,
 watched INTEGER,online INTEGER,onlineRank INTEGER,likeCount INTEGER,updatedAt INTEGER NOT NULL,
 PRIMARY KEY(room,sceneId,bucketAt));
CREATE INDEX IF NOT EXISTS scene_metrics_room_bucket ON scene_metrics(room, bucketAt, online, onlineRank, watched);
CREATE INDEX IF NOT EXISTS scene_events_room_scene ON scene_events(room, sceneId, observedAt);
