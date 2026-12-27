-- Reverse-geocoding cache for OpenStreetMap place names.
-- Coordinates are normalized to four decimal places (~11 m) for cache keys.
-- A NULL place_name records a definitive "not found" result so repeated lookups
-- fall back to coordinates without hitting Nominatim again.

CREATE TABLE place_cache (
  coord_key TEXT PRIMARY KEY NOT NULL,
  lat REAL NOT NULL CHECK (lat >= -90 AND lat <= 90),
  lng REAL NOT NULL CHECK (lng >= -180 AND lng <= 180),
  place_name TEXT,
  resolved_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
);
