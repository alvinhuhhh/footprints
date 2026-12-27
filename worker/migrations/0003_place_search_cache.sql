-- Forward-geocoding search cache for the admin studio place picker.
-- Query keys are normalized (trimmed, collapsed whitespace, lowercase) and store
-- the returned place names + coordinates as JSON, including empty result lists.

CREATE TABLE place_search_cache (
  query_key   TEXT PRIMARY KEY NOT NULL,
  query       TEXT NOT NULL,
  results_json TEXT NOT NULL,
  resolved_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
);
