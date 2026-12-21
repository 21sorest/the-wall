-- One row per saved wall. data is the wall as JSON text, read back without parsing.
-- key_hash is the SHA-256 of the edit key; the key itself never reaches the database.
-- owner_id is the signed-in account that holds the wall (ticket 03).
CREATE TABLE walls (
  id TEXT PRIMARY KEY,
  data TEXT NOT NULL,
  key_hash TEXT NOT NULL,
  owner_id TEXT,
  created_at INTEGER NOT NULL DEFAULT (unixepoch()),
  updated_at INTEGER NOT NULL DEFAULT (unixepoch())
);
