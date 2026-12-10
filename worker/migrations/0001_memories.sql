-- Footprints memories, normalized for Cloudflare D1.
--
-- The memory row holds the queryable/scalar fields; ordered photo metadata lives
-- in memory_photos. Photo bytes stay in R2; memory_photos.src is the R2 key.

CREATE TABLE memories (
  id         TEXT PRIMARY KEY NOT NULL,
  title      TEXT NOT NULL,
  date       TEXT NOT NULL, -- ISO date (YYYY-MM-DD)
  category   TEXT NOT NULL CHECK (category IN ('date', 'trip', 'wishlist')),
  lat        REAL NOT NULL CHECK (lat >= -90 AND lat <= 90),
  lng        REAL NOT NULL CHECK (lng >= -180 AND lng <= 180),
  story      TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
);

CREATE INDEX memories_date_idx ON memories (date);

CREATE TABLE memory_photos (
  memory_id TEXT NOT NULL REFERENCES memories (id) ON DELETE CASCADE,
  position  INTEGER NOT NULL CHECK (position >= 0),
  src       TEXT NOT NULL,
  caption   TEXT,
  taken_at  TEXT,
  lat       REAL CHECK (lat IS NULL OR (lat >= -90 AND lat <= 90)),
  lng       REAL CHECK (lng IS NULL OR (lng >= -180 AND lng <= 180)),
  camera    TEXT,
  PRIMARY KEY (memory_id, position),
  CHECK ((lat IS NULL) = (lng IS NULL))
);
