# Architecture

Footprints is a single Cloudflare Worker that serves a React single-page app, a small authenticated JSON API, memory metadata from D1, and private photo bytes from R2. There is no separate backend, public bucket, or client-side secret.

## System overview

```
GitHub main ──► Actions (npm ci, vite build) ──► wrangler deploy ──► one Worker
                                                                       ├─ Static assets (dist/client)
                                                                       ├─ /api/*      (Worker router)
                                                                       ├─ /media/*    (session → R2)
                                                                       └─ /data/*     (session → assets)

Browser ──► /api/auth/*      PIN unlock + session cookie
        ──► /api/memories    read/write memories in D1
        ──► /api/photos      stream uploads to R2
        ──► /media/<key>     authenticated photo streaming
        ──► /admin           same SPA, admin view
```

- **Build:** `@cloudflare/vite-plugin` builds two environments. The client goes to `dist/client`; the Worker goes to `dist/worker`. The plugin also writes a deploy config that `wrangler deploy` discovers automatically.
- **Routing:** `wrangler.jsonc` sets `run_worker_first` for `/api/*`, `/media/*` and `/data/*`. Everything else goes straight to static assets, with SPA fallback for paths such as `/admin`.
- **Storage:** D1 holds memories and their ordered photo metadata; one private R2 bucket, bound as `PHOTOS`, holds the photo bytes.
- **Secrets:** `APP_PIN_HASH` and `SESSION_SECRET` are Worker secrets. They are never included in the client bundle.
- **Validation:** both client and Worker import `shared/memory.ts` (and `shared/place.ts` for place-search normalization), so validation and keys are identical on both sides.

## Directory layout

```
worker/
  index.ts                 # Router: auth, memories, photos, media, assets
  auth.ts                  # PIN hashing, HMAC session cookie, 401 helper
  memories.ts              # D1 memory/photo queries + CRUD handlers
  photos.ts                # Key/MIME validation, upload, media, delete
  env.ts                   # Env bindings + development detection
  places.ts                # Cached OpenStreetMap Nominatim reverse geocoding + place search
  migrations/0001_memories.sql  # memories + memory_photos schema
  migrations/0002_place_cache.sql # place_cache: coords + place names
  migrations/0003_place_search_cache.sql # cached forward place searches
shared/
  memory.ts                # Memory types, toMemory/toPhoto, sort/parse
  place.ts                 # Shared place-search result type + query normalization
src/
  main.tsx                 # React root
  App.tsx                  # Loads memories; switches map vs /admin
  types.ts                 # Re-exports shared types
  components/
    PasscodeGate.tsx       # Server-backed PIN screen
    AdminPage.tsx          # /admin studio: list, add, edit, delete
    MemoryComposer.tsx     # Create/edit form: photo drop, EXIF, map picker
    MemoryMap.tsx          # Leaflet map, markers, filters, fixed newest-first timeline
    MemoryDrawer.tsx       # Memory detail panel; mobile swipeable bottom sheet
    MemoryPhotoCard.tsx    # Photo frame + metadata rows
    PlaceName.tsx          # Place name lookup with coordinate fallback
    PhotoLightbox.tsx      # Full-size photo overlay with keyboard/focus support
    PhotoImage.tsx         # <img> with HEIC fallback
    icons.tsx              # Inline SVG icons
  lib/
    api.ts                 # Auth + memories + photos + places API client
    config.ts              # Tile URLs and photo source resolution
    pin.ts                 # 4-digit input helpers
    exif.ts                # exifr wrapper
    heic.ts                # Lazy heic-to (libheif) conversion
    places.ts              # Cached place-name lookup + place-search client cache
    categories.ts          # Labels, colors, filters
    format.ts              # Dates, coordinates, slugs
    clipboard.ts           # Copy/download helpers
    markerGlyph.ts         # Leaflet divIcon paths
    style.ts               # CSS variable helpers
    useSwipeSheet.ts       # Mobile bottom-sheet resize/close gesture hook
  index.css                # All application styling
public/
  data/sample/*.webp       # Bundled demo photos, session-gated
  favicon.svg
.github/workflows/deploy.yml
wrangler.jsonc
vite.config.ts
.dev.vars.example
```

## API

| Method + path | Auth | Behavior |
| --- | --- | --- |
| `POST /api/auth/unlock` | PIN body | Rate-limited. Verifies the PIN and sets the session cookie. |
| `GET /api/auth/session` | none | `{ unlocked, configured }`; used on app load. |
| `POST /api/auth/lock` | none | Clears the cookie. |
| `GET /api/memories` | session | Returns the whole sorted memory array, joined from D1. |
| `POST /api/memories` | session + same-origin | Validates one entry and upserts it, replacing its photo rows, in one D1 batch. Used for both create and edit. |
| `DELETE /api/memories/:id` | session + same-origin | Removes the memory and its photo rows; R2 objects stay. |
| `GET /api/places?lat=&lng=` | session | Returns `{ lat, lng, placeName, cached }` from D1 `place_cache` or OpenStreetMap Nominatim (rounded to 4 decimals, ~11 m); `placeName: null` means fall back to coordinates. |
| `GET /api/places/search?q=` | session | Forward-geocodes a place name (2–200 chars) via Nominatim and returns `{ query, results, cached }`, where `results` holds up to five `{ placeName, lat, lng }` items; cached per normalized query in `place_search_cache`, including empty result sets. |
| `POST /api/photos` | session + same-origin | Streams a raw image body to R2 using `X-Object-Key`. |
| `DELETE /api/photos/:key` | session + same-origin | Deletes an R2 object. Not exposed in the admin UI. |
| `GET /media/<key>` | session | Streams a photo from R2. |

JSON responses use `Cache-Control: no-store`. Photo responses use `private, max-age=604800` and include `ETag`, `X-Content-Type-Options: nosniff`, and `Content-Disposition: inline`.

## Authentication

1. `POST /api/auth/unlock` accepts `{ "pin": "1234" }`. The PIN must be exactly four digits.
2. The Worker hashes the PIN with SHA-256 and compares it to `APP_PIN_HASH` using a constant-time loop.
3. Attempts are limited by the `AUTH_RATE_LIMITER` binding: 10 per 60 seconds per `CF-Connecting-IP`, keyed as `pin:<ip>`.
4. On success the Worker issues:

   ```text
   fp_session=v1:<expiry-ms>.<hmac-sha256(secret, payload)>; Path=/; HttpOnly; SameSite=Strict[; Secure]
   ```

   There is deliberately no `Max-Age`, so the browser drops the cookie when it closes. The payload itself expires after 12 hours.
5. Every protected route calls `isAuthenticated`: parse the cookie, recompute the HMAC, compare in constant time, and check the expiry timestamp.
6. `/api/auth/lock` overwrites the cookie with `Max-Age=0`.

Sessions are stateless: the Worker does not store a session list, so changing `SESSION_SECRET` invalidates every existing session. There is no per-user identity or server-side revocation beyond clearing the cookie.

### Development fallbacks

- If `APP_PIN_HASH` is absent **and** the request is from localhost (or `ENVIRONMENT !== "production"`), the PIN is `0000`.
- If `SESSION_SECRET` is absent in that same case, a fixed local-only key is used.
- In production without `APP_PIN_HASH`, unlock returns `503` and the site stays locked. Without `SESSION_SECRET`, no session can be created.
- `Origin` is checked on unlock and on every mutating route; a mismatched origin gets `403`.

## Data and media flow

1. `PasscodeGate` calls `GET /api/auth/session`. The map or admin UI does not mount until `unlocked` is true.
2. `App` calls `GET /api/memories` and parses the payload with `parseMemories` from `shared/memory.ts`. Invalid entries are dropped and the list is sorted by date.
3. `resolvePhotoSrc` maps keys to URLs:
   - `http(s):`, `data:` and `blob:` are unchanged.
   - Leading-slash paths stay on the origin (`/data/sample/*.webp`).
   - Any other string becomes `/media/<key>`.
4. `/media/<key>` requires a session and streams the R2 object. The same route is used by `<img>` rendering, EXIF reads, and HEIC conversion, so no cross-origin CORS rule is needed.
5. `/api/memories` reads the `memories` and `memory_photos` tables on each request and joins them in the Worker. Photo rows are ordered by `position`.
6. Saving validates one entry, upserts the `memories` row, replaces all of that memory's `memory_photos` rows, and returns the new memory count — all in one D1 batch, so a failure cannot leave a half-written memory. Creating and editing use this same path: the composer keeps the original id when editing, so the upsert overwrites the row and its ordered photo set.
7. Admin deletes remove the memory and its photo rows in one batch. Editing can also drop individual saved photo rows. R2 photo objects are left behind intentionally in both cases; `npm run db:orphans:check` reports unreferenced files.
8. Displayed coordinates (memory location, photo GPS metadata, admin composer place chips/picker) are rendered by `PlaceName`, which calls `GET /api/places?lat=&lng=`. The Worker normalizes coordinates to four decimal places (~11 m), checks the D1 `place_cache` table (`coord_key`, `lat`, `lng`, `place_name`, `resolved_at`), and only calls Nominatim on a miss. Both found names and definitive misses (`place_name = NULL`) are cached; network/HTTP failures are not cached. The client also deduplicates in-flight requests, caches results in memory for the session, and debounces lookups while typing coordinates. If no place name exists the UI falls back to formatted coordinates.
9. In the admin composer, `MemoryComposer` also offers a **Search by place name** form backed by `GET /api/places/search?q=`. Searches fire on form submit; the client deduplicates in-flight requests and caches results in memory by normalized query, then lists up to five matches. Clicking a result fills latitude/longitude (six decimals), clears the result list, moves the map pin, and leaves the place name in the search field; the numeric latitude/longitude inputs remain as a manual backup.
10. Nominatim calls (both reverse lookups and forward searches) run server-side with a descriptive contact `User-Agent`, an 8-second abort timeout, and a per-isolate serialized queue with a 1.1-second minimum interval to respect OSM's usage policy. The queue is per isolate, not global across Cloudflare Workers instances; authenticated-only access limits abuse. Forward searches are cached in `place_search_cache` (`query_key`, `query`, `results_json`, `resolved_at`); valid empty result sets are cached, while network/HTTP failures return `502` and are not cached so retries remain possible.

### Upload pipeline

1. The client reads EXIF locally, builds a key `photos/YYYY/MM/DD/<memory-slug>/<file-slug>-<random>.<ext>`, and sends the raw file to `POST /api/photos`.
2. Required headers: `X-Object-Key`, `Content-Type`, and a `Content-Length`. The Worker rejects:
   - keys that do not match the expected shape (`400`),
   - missing length (`411`),
   - bodies over 25 MB (`413`),
   - MIME types that do not match the key extension (`415`).
3. The Worker passes `request.body` straight to `env.PHOTOS.put` — it never buffers the image in memory.
4. After all photos upload, `POST /api/memories` saves the entry containing relative R2 keys.

The admin UI uploads HEIC/HEIF files as-is. `PhotoImage` detects them and converts to JPEG in the browser when native rendering fails; the original file stays in R2 for later re-download.

## EXIF and HEIC pipeline

- `lib/exif.ts` parses TIFF/EXIF/GPS with `exifr`, deriving `takenAt` from `DateTimeOriginal`, `CreateDate`, `ModifyDate`, or `DateTimeDigitized`; normalizing `Make` + `Model`; and validating coordinate bounds.
- The composer runs the parser on local `File` objects before upload, entirely on-device.
- `lib/heic.ts` detects `.heic` / `.heif` by extension or MIME type. `PhotoImage` first tries native rendering; on error or after a 3-second timeout it fetches same-origin `/media` bytes (or uses the local `File`) and converts them.
- Mislabeled uploads that actually contain JPEG, PNG, GIF, WebP or AVIF are detected by magic bytes and wrapped in a Blob with the corrected MIME type instead of invoking the HEIF decoder.
- Real HEIC/HEIF files are converted to JPEG with the lazily imported `heic-to/csp` build (libheif 1.23.7, CSP-safe without `unsafe-eval`). It decodes only the primary image, so multi-image/grid/auxiliary HEIC containers from modern phones do not fail as a whole. Conversions are serialized through a shared promise queue because the decoder uses one WASM worker.
- The returned object URL is revoked on unmount; a conversion that finishes after unmount is revoked immediately. Failures are logged to the console and show the in-card fallback state.
- The dynamic import keeps the large decoder out of the initial chunk; `vite.config.ts` raises the chunk warning limit to 3500 kB (the lazy `heic-to` chunk is about 3.2 MB, main client bundle ~513 kB).

## Client structure

There is no router. `App` checks `window.location.pathname` once: paths ending in `/admin` render `AdminPage`, everything else renders the map. `wrangler.jsonc`'s SPA fallback serves `index.html` for `/admin`.

`AdminPage` lists the published memories with Refresh, Edit and Delete actions. Edit passes the selected `Memory` to `MemoryComposer`, which pre-fills every field plus the saved photo list; a `key` of `memory.id` (or `new`) remounts the composer for each target. Saving keeps the original id, so the upsert replaces that memory's row set rather than creating a duplicate.

`lib/api.ts` centralizes fetches:

- `credentials: 'same-origin'`, `cache: 'no-store'`,
- dispatches a `footprints:unauthorized` event on any `401`, which `PasscodeGate` listens for and uses to re-lock the UI,
- surfaces the Worker's `{ error }` message through `ApiError`.

The timeline is a fixed panel (left column on desktop, bottom card on mobile) rather than a draggable floating panel. `MemoryMap` reverses the parsed oldest-first array and groups it by year so the timeline displays newest events first, and keeps the active card scrolled into view.

On mobile (`max-width: 899px`), `MemoryDrawer` becomes a swipeable bottom sheet powered by `lib/useSwipeSheet.ts`:

- Dragging the handle or header vertically resizes the sheet between its minimum height (roughly 34% of the dynamic viewport, at least 200 px) and fullscreen; releasing at any intermediate height keeps that custom height.
- Swiping down past the minimum, or a fast downward flick, closes the drawer and returns to the timeline. Small pointer movements snap back to the prior height.
- A fullscreen toggle button in the drawer header provides keyboard/button access; it remembers and restores the last custom height. Interactive controls inside the header are excluded from drag starts.
- The hook tracks the primary pointer with pointer capture and handles pointer cancel/lost capture by restoring the previous height. It uses `100dvh` caps with `visualViewport`/`window` resize listeners to clamp heights and detect fullscreen, and the CSS applies safe-area insets to the sheet and fullscreen top edge.

Each photo card in the drawer is a button that opens `PhotoLightbox` through a portal. The lightbox supports Escape to close, ArrowLeft/ArrowRight to cycle photos, click-outside to close, and traps Tab focus inside the dialog; it marks `#root` inert and `aria-hidden` while open, then restores focus to the triggering photo on close. It renders through `PhotoImage`, so lightbox images use the same `/media/<key>` path and HEIC fallback.

## Security and privacy model

- **Private by default:** the R2 bucket is never exposed through a public domain or `r2.dev` URL. Photos and memories are only reachable through the Worker.
- **Server-side auth:** the PIN hash and session secret live in Worker secrets, not the bundle. The client only holds an opaque signed cookie.
- **Rate limiting:** 10 unlock attempts per minute per IP. A 4-digit PIN is still only 10,000 values, so this slows guessing rather than preventing it.
- **CSRF:** cookies are `SameSite=Strict`, and mutating routes also require the request `Origin` to equal the Worker origin.
- **Session lifetime:** no `Max-Age`, 12-hour signed expiry, cleared by the Lock button.
- **Upload safety:** key shape, extension/MIME pairing, and size are validated; uploads are stored as opaque objects and served with `nosniff`.
- **Shared access:** anyone with the PIN has full read/write access. There are no roles, per-person accounts, or audit logs.
- **No encryption:** content is protected by Cloudflare access control and the session gate, not end-to-end encryption.
- **Static assets:** everything under `dist/client` other than `/data/*` is public. Uploaded photos live in R2, and memory metadata lives in D1; neither is in `dist/client`.

## Configuration

| Name | Where | Notes |
| --- | --- | --- |
| `APP_PIN_HASH` | Worker secret / `.dev.vars` | Lowercase hex SHA-256 of the PIN. Blank on localhost means `0000`; blank in production locks the site. |
| `SESSION_SECRET` | Worker secret / `.dev.vars` | HMAC key for session cookies. Rotating it invalidates all sessions. |
| `ENVIRONMENT` | `wrangler.jsonc` var | `production`. Localhost is treated as development regardless. |
| `PHOTOS` | `wrangler.jsonc` R2 binding | Bucket name `footprints-photos` by default. |
| `DB` | `wrangler.jsonc` D1 binding | Database `footprints-db` (`database_id` set for remote deploys). |
| `AUTH_RATE_LIMITER` | `wrangler.jsonc` rate limit binding | `namespace_id: "4201"`, 10 requests per 60 seconds. |
| `CLOUDFLARE_API_TOKEN` | GitHub secret | Deploy workflow. |
| `CLOUDFLARE_ACCOUNT_ID` | GitHub secret | Deploy workflow. |

Local values go in `.dev.vars` (git-ignored); `.dev.vars.example` is the template.

## Build and deployment

`npm run build` runs `tsc -b`, which checks three TypeScript projects:

- `tsconfig.app.json` — `src` + `shared`
- `tsconfig.node.json` — Vite config
- `tsconfig.worker.json` — `worker` + `shared`, with `@cloudflare/workers-types`

Vite then builds the Worker environment and the client environment. `wrangler.jsonc` contains the Worker `main`, D1/R2/rate-limit bindings, asset binding, SPA fallback, and the `run_worker_first` routes. `npx wrangler deploy` deploys the generated `dist/worker` output and the `dist/client` assets together.

The GitHub workflow builds once, applies pending D1 migrations with `wrangler d1 migrations apply footprints-db --remote`, then deploys with `cloudflare/wrangler-action`, passing `APP_PIN_HASH` and `SESSION_SECRET` as Worker secrets. The R2 bucket is created once with `wrangler r2 bucket create footprints-photos`; the D1 database with `wrangler d1 create footprints-db`, then `npm run db:migrate:remote`.

## External services

| Service | Use |
| --- | --- |
| Cloudflare Workers | Serves the SPA, API, and private media route. |
| Cloudflare D1 | Memories and ordered photo metadata. |
| Cloudflare R2 | Private storage for photo bytes. |
| OpenStreetMap tiles | Map tiles and attribution. No API key. |
| OpenStreetMap Nominatim | Server-side reverse geocoding (`/api/places`) and forward place-name search (`/api/places/search`), proxied through session-gated routes and cached in D1. No API key; polite User-Agent and request throttling. |
| Google Fonts | Fraunces and Inter. |
| Google Maps | Outbound "Open in Maps" links. |
| GitHub Actions | Build and deploy on push to `main`. |

Leaflet is bundled from npm. There is no analytics or telemetry.
