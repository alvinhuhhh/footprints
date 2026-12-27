# Footprints

A private, mobile-first anniversary memory map. Dates, trips and someday-list places are pinned on a full-screen Leaflet map, each with a story, photos and the EXIF details behind them.

Footprints is a **single full-stack Cloudflare Worker**: it serves the React app, stores memories in Cloudflare D1, keeps photo bytes in a private R2 bucket, and streams every photo through an authenticated Worker route.

## What's inside

- **Server-side 4-digit PIN gate** — the PIN hash never ships to the browser. A successful unlock sets an HMAC-signed, `HttpOnly`, `SameSite=Strict` session cookie with no `Max-Age`, so closing the browser asks for the PIN again. Login attempts are rate-limited.
- **Private D1 + R2 storage** — memories and photo metadata live in D1; photo bytes live under `photos/YYYY/MM/DD/<slug>/…` in a private R2 bucket. The bucket needs no public URL or CORS rules.
- **Authenticated media** — `/media/<key>` checks the session cookie before streaming from R2. Even the bundled demo photos at `/data/sample/*` are session-gated.
- **Admin studio at `/admin`** — both partners can unlock with the PIN, drop photos, read EXIF on-device, pick a pin on a mini map, and publish. Any published memory can be reopened to edit its story, captions, place or photos. Uploads stream straight to R2; the memory and its photo metadata are written to D1 in one transaction.
- **Full-screen Leaflet map** — category markers, filters, smooth `flyTo` moves, and a fixed, scrollable timeline showing newest memories first. On mobile, the memory drawer is a swipeable bottom sheet: drag its handle or header to resize from a minimum height to fullscreen (or anywhere in between), swipe down past the minimum to close, or use the fullscreen toggle button.
- **Place names instead of raw coordinates** — memory locations, photo GPS links and the admin composer resolve coordinates through a session-gated OpenStreetMap Nominatim reverse-geocode route, falling back to coordinates only when no place name is found. The admin studio can also search for a place by name to fill the coordinates, with the manual latitude/longitude fields kept as a backup. Coordinates, resolved names and forward-search results are cached in D1 so repeated searches do not hit Nominatim again.
- **EXIF-aware photo cards** — `exifr` reads capture time, GPS and camera metadata; JSON values act as a fallback. Click any photo in the memory drawer to open a full-size lightbox with arrow-key navigation and focus management.
- **HEIC support** — browsers that cannot render `.heic` / `.heif` fall back to `heic-to` (libheif WASM) automatically.

## Tech stack

React 19 · TypeScript · Vite 8 · Cloudflare Vite plugin · Cloudflare Workers · Cloudflare D1 · Cloudflare R2 · Leaflet · exifr · heic-to · GitHub Actions

## Local development

```bash
npm ci
cp .dev.vars.example .dev.vars
npm run db:migrate:local
npm run dev
```

Open the printed URL. `npm run dev` runs the real Worker through the Cloudflare Vite plugin, with local D1 and R2 emulated by Wrangler/Miniflare. On localhost, an empty `APP_PIN_HASH` means the PIN is **`0000`**.

A fresh local database starts empty, so the map is blank until you add memories through `/admin`.

### Worker configuration

| Name | Where | Purpose |
| --- | --- | --- |
| `APP_PIN_HASH` | Worker secret | Lowercase hex SHA-256 of the 4-digit PIN. Required in production; blank on localhost falls back to `0000`. |
| `SESSION_SECRET` | Worker secret | HMAC key used to sign session cookies. Required in production; a throwaway key is used on localhost. |
| `ENVIRONMENT` | `wrangler.jsonc` var | `production`. Localhost is treated as development regardless. |
| `PHOTOS` | R2 binding | Private bucket for photo bytes. |
| `DB` | D1 binding | Database for memories and photo metadata (`footprints-db`). |

Do not commit real secrets. `.dev.vars` is git-ignored; `.dev.vars.example` documents the local shape.

```bash
# Generate a PIN hash
node -e "console.log(require('crypto').createHash('sha256').update('1234').digest('hex'))"

# Generate a session secret
openssl rand -hex 32
```

## Using the admin studio

1. Open `/admin` and enter the PIN.
2. Click **New memory**.
3. Drop up to 12 HEIC/HEIF/JPG/WebP files (25 MB each). EXIF date, GPS and camera model are read locally.
4. Fill in the title, date and story. Search for the place by name (pick a result to fill the coordinates), or use coordinates from a photo's GPS chip, type them manually, or click the mini map.
5. Click **Upload & save**. Photos stream privately to R2, then the entry and its photo metadata are written to D1.

To edit, click the pencil button on a published memory. The composer reopens pre-filled with its title, date, category, story, coordinates and saved photos. Captions and photo GPS chips stay editable, saved photos can be removed, and new ones can be added; **Save changes** writes under the original memory id, so the same upsert replaces the memory's whole photo row set; **Reset** discards unsaved edits.

Both partners share the same PIN and the same content. **Lock** clears the cookie and returns to the map. **Refresh** re-reads D1. Deleting a memory removes it and its photo metadata in one transaction, and removing a saved photo while editing drops that photo row too; in both cases the uploaded R2 objects stay in the bucket, and `npm run db:orphans:check` can find the unreferenced files.

### Database

Memories and photo metadata live in the `memories` and `memory_photos` tables; the `place_cache` table stores rounded coordinates and their OpenStreetMap place names (including cached misses), and `place_search_cache` stores cached forward place-name searches with their coordinate results. Schema migrations are in `worker/migrations/`.

```bash
npm run db:migrate:local     # apply migrations to the local D1 database
npm run db:migrate:remote    # apply migrations to production D1

# Export a backup
npx wrangler d1 export footprints-db --remote --output=backup/footprints.sql
```

`GET /api/memories` reads D1 on every request; there is no cache to bust. Saving — new or edited — replaces one memory and all of its photo rows in a single D1 batch, so a failed save cannot leave a half-written memory.

`npm run db:verify:remote` compares D1 against a JSON snapshot in `backup/memories.live.json`. `npm run db:orphans:check` reports R2 photos that no current D1 memory references; `npm run db:orphans:delete` removes only keys matching the app's photo-key format. Both orphan commands need `CLOUDFLARE_ACCOUNT_ID` and a `CLOUDFLARE_API_TOKEN` with R2 read/write access, and they refuse to delete anything unless the D1 verification passes first. Delete runs only against the remote database; use `--force-local-delete` if you really mean to delete production objects based on local test rows.

### Memory schema

```jsonc
[
  {
    "id": "santorini-no-plans-2022",
    "title": "Santorini, no plans",
    "date": "2022-07-08",
    "category": "trip",              // "date" | "trip" | "wishlist"
    "coords": [36.3932, 25.4615],    // [lat, lng]
    "story": "No itinerary, one ferry ticket…",
    "photos": [
      {
        "src": "photos/2022/07/09/santorini/caldera.webp",
        "caption": "White walls, blue water, zero plans.",
        "takenAt": "2022-07-09T11:06:00.000Z",
        "gps": [36.4618, 25.3762],
        "camera": "Apple iPhone 13 Pro"
      }
    ]
  }
]
```

`id`, `title`, `date`, `category` and `coords` are required; entries are validated on save, and photos without a `src` are dropped. Entries are sorted chronologically by `date`; the map timeline displays them newest first.

### Photo paths

- `https://…`, `data:` and `blob:` sources are used as-is.
- Paths starting with `/` stay on this origin (used by the bundled `/data/sample/*.webp` demo photos).
- Anything else is an **R2 object key** and is served privately at `/media/<key>`. For example, `photos/2022/07/09/caldera.webp` becomes `/media/photos/2022/07/09/caldera.webp`.

Uploaded keys match `photos/YYYY/MM/DD/<memory-slug>/<file-slug>-<random>.<ext>`; the Worker validates that shape and the image MIME type.

## Deployment

Pushes to `main` trigger [`.github/workflows/deploy.yml`](.github/workflows/deploy.yml), which can also be run manually:

1. `npm ci` and `npm run build` (client + Worker).
2. `wrangler d1 migrations apply footprints-db --remote` applies any pending schema migrations.
3. `wrangler deploy` through `cloudflare/wrangler-action`, with `APP_PIN_HASH` and `SESSION_SECRET` uploaded as Worker secrets.

One-time setup:

1. Create the private bucket (or change the name in `wrangler.jsonc`):

   ```bash
   npx wrangler r2 bucket create footprints-photos
   ```

2. Create the D1 database (or change the name in `wrangler.jsonc`) and apply the schema:

   ```bash
   npx wrangler d1 create footprints-db
   npm run db:migrate:remote
   ```

3. Add these GitHub repository secrets:

   | Secret | Value |
   | --- | --- |
   | `CLOUDFLARE_API_TOKEN` | Token with Workers Scripts, R2 edit, and D1 edit permissions. |
   | `CLOUDFLARE_ACCOUNT_ID` | Your Cloudflare account ID. |
   | `APP_PIN_HASH` | SHA-256 hex of the shared PIN. |
   | `SESSION_SECRET` | Long random string. |

4. Push to `main`.

Manual deploy:

```bash
npm run deploy   # build, apply remote migrations, then wrangler deploy
```

To set or rotate secrets directly:

```bash
npx wrangler secret put APP_PIN_HASH
npx wrangler secret put SESSION_SECRET
```

`npm run build` uses the Cloudflare Vite plugin to build the client into `dist/client` and the Worker into `dist/worker`, including a generated deploy config. `wrangler deploy` picks that config up automatically.

## Privacy and security

This is meaningfully more private than the earlier static build, but it is still casual privacy for two people:

- D1 and R2 are private. Memories and photos are only reachable through the Worker after a valid session cookie, so there are no public object URLs.
- The PIN is checked server-side against `APP_PIN_HASH`; only the hash lives in the Worker secret store, never in the client bundle.
- A 4-digit PIN is still a 10,000-value space. Unlock attempts are rate-limited to 10 per minute per IP, and the session cookie lasts at most 12 hours (and disappears when the browser closes).
- Everyone with the PIN can read and edit everything. There are no per-person accounts or audit trail.
- Content is not encrypted at rest beyond Cloudflare's storage. A Cloudflare account compromise exposes the database and bucket.
- Session cookies are HMAC-signed, `HttpOnly`, `SameSite=Strict`, and `Secure` over HTTPS. Mutating routes also check the request `Origin`.

## Commands

```bash
npm ci            # install from package-lock.json
npm run dev       # full-stack Vite + Worker dev server
npm run typecheck # tsc -b (client + Worker projects)
npm run build     # tsc -b && vite build
npm run lint      # oxlint
npm run preview   # preview the built Worker locally
npm run deploy    # build, apply remote migrations, then wrangler deploy
```

## Project layout

```
worker/
  index.ts              # Worker router: API, private media, assets
  auth.ts               # PIN verification, signed session cookie
  memories.ts           # D1 read/write for memories and their photos
  photos.ts             # validate/stream uploads and private /media
  places.ts             # cached Nominatim reverse geocode + place search
  env.ts                # bindings and environment helpers
  migrations/           # D1 schema (memories, place_cache, place_search_cache)
shared/
  memory.ts             # shared types + runtime validation
  place.ts              # shared place-search result type + query normalization
src/
  App.tsx               # map shell, /admin switch, data loading
  components/
    PasscodeGate.tsx    # PIN screen backed by the Worker session
    AdminPage.tsx       # /admin studio: list, add, edit, delete
    MemoryComposer.tsx  # create/edit form: photo drop, EXIF, place search, map picker
    MemoryMap.tsx       # Leaflet map, markers, filters, fixed newest-first timeline
    MemoryDrawer.tsx    # memory detail panel; mobile swipeable bottom sheet
    MemoryPhotoCard.tsx # photo + EXIF details
    PlaceName.tsx       # resolved place name with coordinate fallback
    PhotoLightbox.tsx   # full-size photo viewer with keyboard/focus handling
    PhotoImage.tsx      # HEIC-aware image renderer
    icons.tsx
  lib/                  # API client, place cache, config, EXIF, HEIC, formatting, swipe-sheet hook
public/
  data/sample/*.webp    # bundled demo photos (session-gated)
  favicon.svg
scripts/verify-d1.mjs   # D1 verification + R2 orphan checks
.github/workflows/deploy.yml
wrangler.jsonc
vite.config.ts
.dev.vars.example
```
