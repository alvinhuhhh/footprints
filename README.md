# Footprints

A private, mobile-first anniversary memory map. Dates, trips and someday-list places are pinned on a full-screen Leaflet map, each with a story, photos and the EXIF details behind them.

Footprints is a **single full-stack Cloudflare Worker**: it serves the React app, stores memories and photos in a private R2 bucket, and streams every photo through an authenticated Worker route.

## What's inside

- **Server-side 4-digit PIN gate** — the PIN hash never ships to the browser. A successful unlock sets an HMAC-signed, `HttpOnly`, `SameSite=Strict` session cookie with no `Max-Age`, so closing the browser asks for the PIN again. Login attempts are rate-limited.
- **Private R2 storage** — memories live at the R2 key `data/memories.json`; photos live under `photos/YYYY/MM/DD/<slug>/…`. The bucket needs no public URL or CORS rules.
- **Authenticated media** — `/media/<key>` checks the session cookie before streaming from R2. Even the bundled demo photos at `/data/sample/*` are session-gated.
- **Admin studio at `/admin`** — both partners can unlock with the PIN, drop photos, read EXIF on-device, pick a pin on a mini map, and publish. Uploads stream straight to R2; the memory is written to the shared JSON file.
- **Full-screen Leaflet map** — category markers, filters, smooth `flyTo` moves, and a scrollable top-to-bottom chronological timeline.
- **EXIF-aware photo cards** — `exifr` reads capture time, GPS and camera metadata; JSON values act as a fallback.
- **HEIC support** — browsers that cannot render `.heic` / `.heif` fall back to `heic2any` automatically.

## Tech stack

React 19 · TypeScript · Vite 8 · Cloudflare Vite plugin · Cloudflare Workers · Cloudflare R2 · Leaflet · exifr · heic2any · GitHub Actions

## Local development

```bash
npm ci
cp .dev.vars.example .dev.vars
npm run dev
```

Open the printed URL. `npm run dev` runs the real Worker through the Cloudflare Vite plugin, with a local R2 bucket emulated by Wrangler/Miniflare. On localhost, an empty `APP_PIN_HASH` means the PIN is **`0000`**.

On the first read the Worker seeds `data/memories.json` from [`worker/seed-memories.json`](worker/seed-memories.json), so the demo map works with no setup.

### Worker configuration

| Name | Where | Purpose |
| --- | --- | --- |
| `APP_PIN_HASH` | Worker secret | Lowercase hex SHA-256 of the 4-digit PIN. Required in production; blank on localhost falls back to `0000`. |
| `SESSION_SECRET` | Worker secret | HMAC key used to sign session cookies. Required in production; a throwaway key is used on localhost. |
| `ENVIRONMENT` | `wrangler.jsonc` var | `production`. Localhost is treated as development regardless. |
| `PHOTOS` | R2 binding | Bucket that holds both photos and `data/memories.json`. |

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
4. Fill in the title, date and story. Pick coordinates from a photo's GPS chip, type them, or click the mini map.
5. Click **Upload & save**. Photos stream privately to R2, then the entry is written to `data/memories.json`.

Both partners share the same PIN and the same content. **Lock** clears the cookie and returns to the map. **Refresh** re-reads R2. Deleting a memory removes the entry; its uploaded photo objects stay in the bucket.

### Editing the JSON directly

The admin page is the normal path, but the R2 object is plain JSON. You can download, edit, and re-upload it with Wrangler:

```bash
npx wrangler r2 object get footprints-photos/data/memories.json --file=memories.json
# edit memories.json, then:
npx wrangler r2 object put footprints-photos/data/memories.json \
  --file=memories.json --content-type="application/json"
```

The running Worker reads the object on every `GET /api/memories`; there is no cache to bust.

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

`id`, `title`, `date`, `category` and `coords` are required; invalid entries are dropped on read. Photos without a `src` are dropped. Entries are sorted chronologically by `date`.

### Photo paths

- `https://…`, `data:` and `blob:` sources are used as-is.
- Paths starting with `/` stay on this origin (used by the bundled `/data/sample/*.webp` demo photos).
- Anything else is an **R2 object key** and is served privately at `/media/<key>`. For example, `photos/2022/07/09/caldera.webp` becomes `/media/photos/2022/07/09/caldera.webp`.

Uploaded keys match `photos/YYYY/MM/DD/<memory-slug>/<file-slug>-<random>.<ext>`; the Worker validates that shape and the image MIME type.

## Deployment

Pushes to `main` trigger [`.github/workflows/deploy.yml`](.github/workflows/deploy.yml), which can also be run manually:

1. `npm ci` and `npm run build` (client + Worker).
2. `wrangler deploy` through `cloudflare/wrangler-action`, with `APP_PIN_HASH` and `SESSION_SECRET` uploaded as Worker secrets.

One-time setup:

1. Create the private bucket (or change the name in `wrangler.jsonc`):

   ```bash
   npx wrangler r2 bucket create footprints-photos
   ```

2. Add these GitHub repository secrets:

   | Secret | Value |
   | --- | --- |
   | `CLOUDFLARE_API_TOKEN` | Token with Workers Scripts and R2 edit permissions. |
   | `CLOUDFLARE_ACCOUNT_ID` | Your Cloudflare account ID. |
   | `APP_PIN_HASH` | SHA-256 hex of the shared PIN. |
   | `SESSION_SECRET` | Long random string. |

3. Push to `main`.

Manual deploy:

```bash
npm run deploy   # build, then wrangler deploy
```

To set or rotate secrets directly:

```bash
npx wrangler secret put APP_PIN_HASH
npx wrangler secret put SESSION_SECRET
```

`npm run build` uses the Cloudflare Vite plugin to build the client into `dist/client` and the Worker into `dist/worker`, including a generated deploy config. `wrangler deploy` picks that config up automatically.

## Privacy and security

This is meaningfully more private than the earlier static build, but it is still casual privacy for two people:

- R2 is private. Memories and photos are only reachable through the Worker after a valid session cookie, so there are no public object URLs.
- The PIN is checked server-side against `APP_PIN_HASH`; only the hash lives in the Worker secret store, never in the client bundle.
- A 4-digit PIN is still a 10,000-value space. Unlock attempts are rate-limited to 10 per minute per IP, and the session cookie lasts at most 12 hours (and disappears when the browser closes).
- Everyone with the PIN can read and edit everything. There are no per-person accounts or audit trail.
- Content is not encrypted at rest beyond Cloudflare's storage. A Cloudflare account compromise exposes the bucket.
- Session cookies are HMAC-signed, `HttpOnly`, `SameSite=Strict`, and `Secure` over HTTPS. Mutating routes also check the request `Origin`.

## Commands

```bash
npm ci            # install from package-lock.json
npm run dev       # full-stack Vite + Worker dev server
npm run typecheck # tsc -b (client + Worker projects)
npm run build     # tsc -b && vite build
npm run lint      # oxlint
npm run preview   # preview the built Worker locally
npm run deploy    # build, then wrangler deploy
```

## Project layout

```
worker/
  index.ts              # Worker router: API, private media, assets
  auth.ts               # PIN verification, signed session cookie
  memories.ts           # read/write data/memories.json in R2
  photos.ts             # validate/stream uploads and private /media
  env.ts                # bindings and environment helpers
  seed-memories.json    # first-run seed data
shared/
  memory.ts             # shared types + runtime validation
src/
  App.tsx               # map shell, /admin switch, data loading
  components/
    PasscodeGate.tsx    # PIN screen backed by the Worker session
    AdminPage.tsx       # /admin studio and memory list
    MemoryComposer.tsx  # photo drop, EXIF, map picker, publish
    MemoryMap.tsx       # Leaflet map, markers, filters, vertical timeline
    MemoryDrawer.tsx    # bottom sheet / side drawer
    MemoryPhotoCard.tsx # photo + EXIF details
    PhotoImage.tsx      # HEIC-aware image renderer
    icons.tsx
  lib/                  # API client, config, EXIF, HEIC, formatting
public/
  data/sample/*.webp    # bundled demo photos (session-gated)
  favicon.svg
.github/workflows/deploy.yml
wrangler.jsonc
vite.config.ts
.dev.vars.example
```
