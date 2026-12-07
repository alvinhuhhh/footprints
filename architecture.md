# Architecture

Footprints is a fully client-side React single-page app. It loads a JSON list of memories, renders them on a Leaflet map, and resolves photos either from the app origin or from a public Cloudflare R2 bucket. There is no API, database, Worker-side logic, or runtime secret.

## System overview

- **Build:** Vite compiles `index.html`, `src/main.tsx` and the CSS into `dist/`. TypeScript is checked by `tsc -b` as part of `npm run build`.
- **Hosting:** Cloudflare Workers Static Assets serves `dist/` according to `wrangler.jsonc`. The Worker has no `main` script and no routes; it only serves files, with `not_found_handling: "single-page-application"` so unknown paths fall back to `index.html`.
- **Media:** Bundled demo WebP files ship in `dist/data/sample/`. Real photos live in an optional public R2 bucket and are fetched directly by the browser using keys stored in the memory data.
- **Client logic:** PIN verification, JSON validation, map interaction, EXIF parsing and HEIC conversion all run in the browser.

```
GitHub main ──► Actions (npm ci, vite build) ──► wrangler deploy ──► Worker assets (dist/)
Browser ──► SPA ──► /data/memories.json        (same origin)
              └───► VITE_R2_PUBLIC_URL/<key>    (public R2, optional)
```

## Directory layout

```
src/
  main.tsx                 # React root; imports Leaflet CSS and index.css
  App.tsx                  # fetch + validate memories, filter/selection state
  types.ts                 # Memory, MemoryPhoto, categories, metadata
  components/
    PasscodeGate.tsx       # PIN entry and unlock state
    MemoryMap.tsx          # Leaflet instance, tiles, markers, routes, timeline
    MemoryDrawer.tsx       # selected memory detail panel
    MemoryPhotoCard.tsx    # photo frame + EXIF metadata rows
    PhotoImage.tsx         # <img> with HEIC fallback and loading states
    DevMemoryDraftModal.tsx# dev-only authoring workflow
    icons.tsx              # inline SVG icon set
  lib/
    config.ts              # env values, tile URL, photo URL resolution
    pin.ts                 # SHA-256 verification, localStorage unlock
    exif.ts                # exifr wrapper and fallback merge
    heic.ts                # lazy heic2any conversion
    categories.ts          # labels, colors, filter definitions
    format.ts              # dates, coordinates, distances, slugs
    clipboard.ts           # copy/download helpers
    markerGlyph.ts         # SVG paths for Leaflet divIcon markers
    style.ts               # CSS custom-property helpers
  index.css                # all application styling
public/
  data/memories.json       # the content source of truth
  data/sample/*.webp       # bundled demo photos
  favicon.svg
.github/workflows/deploy.yml
wrangler.jsonc
vite.config.ts
.env.example
```

There is no router; the app is a single map view with local UI state.

## Data and media flow

1. `PasscodeGate` wraps `FootprintsApp`, so the data fetch only starts after the PIN is accepted (or an unlock is restored).
2. `App` fetches `/data/memories.json` with `cache: 'no-cache'` and `Accept: application/json`.
3. `toMemory` / `toPhoto` validate the payload at runtime: `id`, `title`, `date`, `category` and `coords` are required; invalid entries and photos without `src` are dropped; a `polyline` needs at least two valid points. Entries are sorted chronologically by `date`.
4. `App` derives category counts, the visible set for the active filter, the year range, and the selected memory. Selecting a memory opens `MemoryDrawer`; `MemoryMap` flies the camera to the pin with an offset so the marker stays visible beside the drawer.
5. `MemoryMap` creates the Leaflet map once and then updates imperative layers from React effects. Markers are `L.divIcon` elements, trip routes are two stacked polylines, and the timeline is a scrollable strip. Arrow keys move between memories and Escape closes the drawer.
6. Photos are resolved by `resolvePhotoSrc`:
   - `http(s):`, `data:` and `blob:` URLs are used unchanged.
   - Paths beginning with `/` stay on the app origin (used by `public/data/sample/`).
   - Other paths are treated as R2 keys and joined to `VITE_R2_PUBLIC_URL`; with no base URL they resolve against the app origin.
7. `MemoryPhotoCard` asks `exifr` for metadata from the resolved image and merges it with the JSON values, preferring embedded EXIF. `PhotoImage` renders the result, so each card shows capture time, camera and photo GPS when available.

## EXIF and HEIC pipeline

- `lib/exif.ts` parses only TIFF/EXIF/GPS tags. It derives `takenAt` from `DateTimeOriginal`, then `CreateDate`, `ModifyDate` and `DateTimeDigitized`; normalizes `Make` + `Model` into one camera string; and validates latitude/longitude bounds. Parse failures are non-fatal and fall back to the JSON fields.
- The same parser runs on `File` objects in the dev authoring modal, entirely on-device.
- `lib/heic.ts` detects `.heic` / `.heif` by extension or MIME type. `PhotoImage` first tries native rendering; if the image errors, or has not loaded after 3 seconds, it dynamically imports `heic2any`, fetches the bytes, converts to JPEG (quality 0.86), and swaps in an object URL. The URL is revoked on unmount. The dynamic import keeps the large decoder out of the initial path; `vite.config.ts` raises the chunk warning limit to 1500 kB for that WASM-bearing chunk.
- Remote EXIF reads and HEIC conversion both fetch image bytes, so cross-origin R2 photos need CORS `GET` from the app origin. Plain `<img>` rendering does not.

## PIN gate

- `lib/pin.ts` accepts exactly four digits, hashes the input with Web Crypto SHA-256, and compares the hex digest against `VITE_APP_PIN_HASH` with a length-stable byte loop.
- A successful unlock writes a signature (`dev|prod:<hash>`) to `localStorage` under `footprints.unlocked.v1`. Changing the configured hash or switching between dev and production invalidates stored unlocks.
- With no hash configured, development accepts `0000`; a production build accepts nothing and shows a configuration error, effectively locking the site.
- The gate only controls the React UI. The hash is in the bundle, the check has no rate limit, and 4 digits is a 10,000-value space, so it is casual privacy rather than access control.

## Security and privacy model

- No credentials are shipped: the Worker needs no secret, and the browser receives only the PIN hash and the public R2 base URL. There is no upload token.
- The PIN gate does not protect the data. `public/data/memories.json`, the bundled sample photos, and any R2 objects are public URLs and can be fetched without unlocking the UI. The gate only keeps a casual visitor from browsing the map.
- Actual privacy would require a server-side gate, non-public storage, or client-side encryption of the content; none of those are implemented.
- Dev authoring UI and its data paths are gated behind `import.meta.env.DEV`, so production users see no file inputs, draft JSON, or R2 key helpers.

## Dev authoring tools

`DevMemoryDraftModal` is rendered only when `import.meta.env.DEV` is true, and the header button is hidden in production builds. It accepts up to 12 HEIC/HEIF/JPEG/WebP files, previews HEIC through `heic2any`, reads EXIF on-device, and builds an object key of the form `photos/YYYY/MM/DD/<title-slug>/<file-slug>.<ext>`. For trips with multiple GPS-tagged photos it can also derive a polyline in upload order. The generated JSON can be copied or downloaded; nothing is uploaded, and the panel only prints a Wrangler command example.

## External services

| Service | Use |
| --- | --- |
| OpenStreetMap tile servers (`{s}.tile.openstreetmap.org`) | Map tiles and attribution. No API key. |
| Google Fonts | Fraunces and Inter, loaded from `index.html`. |
| Google Maps | "Open in Maps" links for memory and photo coordinates (outbound only). |
| Cloudflare Workers Static Assets | Serves the built SPA and assets. |
| Cloudflare R2 | Optional public object storage for photos. |
| GitHub Actions | Builds and deploys on push to `main`. |

Leaflet itself is bundled from npm, not loaded from a CDN. There is no analytics or telemetry.

## Build and deployment

`npm run build` runs `tsc -b` and then `vite build`. Vite inlines `VITE_R2_PUBLIC_URL` and `VITE_APP_PIN_HASH` into the bundle at build time, so a new value requires a new build. `npm run preview` serves the result locally.

`.github/workflows/deploy.yml` runs on pushes to `main` and on `workflow_dispatch`:

1. `actions/checkout` and `actions/setup-node` (Node 26, npm cache).
2. `npm ci`.
3. `npm run build` with `VITE_R2_PUBLIC_URL` and `VITE_APP_PIN_HASH` from repository variables, falling back to repository secrets.
4. `cloudflare/wrangler-action` running `wrangler deploy`, authenticated with the `CLOUDFLARE_API_TOKEN` and `CLOUDFLARE_ACCOUNT_ID` secrets.

A manual deploy is `npm run build && npx wrangler deploy`. The Worker uploads only `dist/`; it never handles photo uploads or reads the R2 bucket.

## Configuration

| Variable | Where | Notes |
| --- | --- | --- |
| `VITE_R2_PUBLIC_URL` | Local `.env.local`, CI variables | Public R2 base URL without a trailing slash; relative photo keys are appended to it. |
| `VITE_APP_PIN_HASH` | Local `.env.local`, CI variables | Lowercased hex SHA-256 of the 4-digit PIN. Empty means dev fallback `0000`, but locks out production builds. |
| `CLOUDFLARE_API_TOKEN` | GitHub secret | Used by the deploy workflow. |
| `CLOUDFLARE_ACCOUNT_ID` | GitHub secret | Used by the deploy workflow. |

`.env.example` documents the two Vite variables; `.env.local` is git-ignored.
