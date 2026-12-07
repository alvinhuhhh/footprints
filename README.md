# Footprints

A mobile-first, private anniversary memory map. Dates, trips and someday-list places are pinned on a full-screen Leaflet map, each with a story, photos and the EXIF details behind them.

Footprints builds to **100% static assets** and deploys as a Cloudflare Worker asset bundle. There is no API and no server-side secret. Real photos are served from public Cloudflare R2 object storage; the browser never receives an upload credential.

## What's inside

- **4-digit PIN gate** — SHA-256 comparison against `VITE_APP_PIN_HASH`, 4-digit enforcement, remembered unlock in `localStorage`, and a local-dev fallback PIN of `0000`.
- **Full-screen Leaflet map** — category markers, dashed trip routes, category filters, smooth `flyTo` camera moves, and a chronological timeline.
- **Memory drawer** — responsive bottom sheet on mobile and side drawer on desktop, with stories, route distance, coordinates and a photo stack.
- **EXIF-aware photo cards** — `exifr` reads `DateTimeOriginal`, GPS and camera `Make` / `Model`; JSON values are used as a fallback.
- **HEIC support** — browsers that cannot render `.heic` / `.heif` in an `<img>` fall back to `heic2any` automatically. Photos use `image-orientation: from-image`.
- **Dev-only authoring tool** — drag iPhone HEIC/JPG/WebP files, extract EXIF on-device, refine the pin on a mini map, and copy/download a ready-to-paste `memories.json` entry plus the R2 object keys.
- **Static Cloudflare Worker deployment** — `wrangler.jsonc` serves only `./dist` with SPA fallback.

## Tech stack

React 19 · TypeScript · Vite · Leaflet · exifr · heic2any · Cloudflare Workers Static Assets · Cloudflare R2 · GitHub Actions

## Local development

```bash
npm ci
cp .env.example .env.local
npm run dev
```

Open the printed local URL. In development, if `VITE_APP_PIN_HASH` is empty, the PIN is **`0000`**.

### Environment variables

| Variable | Purpose |
| --- | --- |
| `VITE_R2_PUBLIC_URL` | Public base URL of the R2 bucket (custom domain or `r2.dev`). No trailing slash; a trailing slash is stripped at runtime. |
| `VITE_APP_PIN_HASH` | Hex SHA-256 of the 4-digit PIN. Leave empty locally for the `0000` fallback. |

Generate a PIN hash:

```bash
node -e "console.log(require('crypto').createHash('sha256').update('1234').digest('hex'))"
```

Vite inlines these values at build time, so changing either variable requires a rebuild.

> **Production caveat:** an empty `VITE_APP_PIN_HASH` in a production build locks everyone out. Without a hash, `verifyPin` only accepts the dev fallback when `import.meta.env.DEV` is true; production rejects every PIN. Set the hash before deploying.

## Privacy

The PIN is casual privacy for a shared personal link, not cryptographic access control:

- The hash and the entire app bundle are public, and the PIN is only 4 digits (10,000 combinations), checked client-side with no rate limiting.
- Anything in `public/` — including `memories.json` (titles, dates, coordinates, stories) and the sample photos — is publicly fetchable by URL whether or not the UI is unlocked.
- When R2 is used, photos are served from a public bucket. The PIN gate does not protect the objects themselves.
- There is no encryption and no server-side authorization. Treat the deployed site as unlisted, not secret.

## Adding memories and photos

1. **Extract the metadata.** Run `npm run dev` and click **Author Memory JSON (Dev)** in the map header. Drop the photos; `exifr` reads capture time, GPS and camera information entirely on-device. HEIC previews are converted with `heic2any` when the browser cannot render them natively.
2. **Pick the memory pin.** Use a photo's GPS chip, type coordinates, or click the mini map. For a trip, attach at least two GPS-tagged photos to build a route polyline from their upload order.
3. **Upload the photos to R2**, preserving the generated object key (for example `photos/2022/07/09/santorini/caldera.webp`). Use the R2 dashboard or Wrangler:

   ```bash
   npx wrangler r2 object put <BUCKET>/photos/2022/07/09/santorini/caldera.webp \
     --file="./caldera.webp" \
     --content-type="image/webp"
   ```

4. **Paste the generated entry** into [`public/data/memories.json`](public/data/memories.json). The file is served at `/data/memories.json`.
5. **Commit and deploy.** `git push` to `main` rebuilds the Worker; photos are independent of the Worker deploy and can be uploaded before or after.

If you skip the dev tool, iPhone HEIF files can be used as-is (the browser converts them), but exporting WebP or JPEG is smaller and avoids depending on R2 CORS for conversion. `.webp`, `.jpg` / `.jpeg`, `.heic` / `.heif` are supported.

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
    "polyline": [                    // optional trip route, at least 2 points
      [37.9838, 23.7275],
      [36.3932, 25.4615]
    ],
    "photos": [
      {
        "src": "photos/2022/07/09/santorini/caldera.webp", // relative to VITE_R2_PUBLIC_URL
        "caption": "White walls, blue water, zero plans.",
        "takenAt": "2022-07-09T11:06:00.000Z",
        "gps": [36.4618, 25.3762],
        "camera": "Apple iPhone 13 Pro"
      }
    ]
  }
]
```

`id`, `title`, `date`, `category` and `coords` are required; entries missing them are dropped at load. Photos without a `src` are dropped, and a polyline needs at least two valid points. Entries are sorted chronologically by `date`.

### Photo paths

- `https://…`, `data:` and `blob:` sources are used as-is.
- `/local/path.webp` (leading slash) stays on the app origin — this is how the bundled demo photos in `public/data/sample/` are served.
- Everything else is treated as an **R2 object key** and joined to `VITE_R2_PUBLIC_URL`. For example, `photos/2022/07/09/caldera.webp` becomes `https://pub-….r2.dev/photos/2022/07/09/caldera.webp`. With no base URL configured, relative keys resolve against the app origin.

### R2 setup

1. Create a bucket for photos and connect a public custom domain or enable the public `r2.dev` URL.
2. Allow `GET` from the app origin. Ordinary `<img>` rendering does not need CORS, but client-side EXIF reads and in-browser HEIC conversion fetch the object bytes, so both need an R2 CORS rule for your deployed origin.
3. Upload objects and use their keys in `memories.json`. No Worker endpoint or upload token is required.

## Dev-only JSON author helper

Run `npm run dev` and click **Author Memory JSON (Dev)** in the map header:

1. Drop local `.heic`, `.heif`, `.jpg`, `.jpeg` or `.webp` files (up to 12).
2. `exifr` extracts capture time, GPS and camera information entirely on-device.
3. HEIC previews use `heic2any` when the browser cannot render them natively.
4. Pick or refine the memory pin on the mini map, or click a photo's GPS chip.
5. Copy/download the generated `memories.json` entry. Each photo's future R2 key is shown with copy buttons and a Wrangler command example.

The button and modal are gated behind `import.meta.env.DEV`. Production builds have no authoring UI. The tool uploads nothing; your photos stay in the browser.

## Deployment

Pushes to `main` trigger [`.github/workflows/deploy.yml`](.github/workflows/deploy.yml), which can also be run manually via `workflow_dispatch`. The workflow:

1. Checks out the repo and installs with `npm ci`.
2. Runs `npm run build` with `VITE_R2_PUBLIC_URL` and `VITE_APP_PIN_HASH` injected, so the values are baked into the bundle.
3. Runs `wrangler deploy` via `cloudflare/wrangler-action`.

`wrangler.jsonc` serves only the build output:

```jsonc
{
  "name": "footprints",
  "compatibility_date": "2026-12-01",
  "assets": {
    "directory": "./dist",
    "not_found_handling": "single-page-application"
  }
}
```

In GitHub, add:

- `CLOUDFLARE_API_TOKEN` and `CLOUDFLARE_ACCOUNT_ID` as repository secrets.
- `VITE_R2_PUBLIC_URL` and `VITE_APP_PIN_HASH` as repository **variables** (secrets also work as a fallback).

Manual deploy:

```bash
npm run build
npx wrangler deploy
```

## Commands

```bash
npm ci            # install from package-lock.json
npm run dev       # Vite dev server with the dev author tool
npm run typecheck # tsc --noEmit
npm run build     # tsc -b && vite build
npm run lint      # oxlint
npm run preview   # preview the production build
```

## Project layout

```
public/
  data/memories.json      # memory entries (edit this)
  data/sample/            # bundled demo WebP photos
src/
  App.tsx                 # load/validate data, filter and selection state
  components/
    PasscodeGate.tsx      # 4-digit PIN screen
    MemoryMap.tsx         # Leaflet map, markers, routes, filters, timeline
    MemoryDrawer.tsx      # bottom sheet / side drawer
    MemoryPhotoCard.tsx   # photo + EXIF details
    PhotoImage.tsx        # HEIC-aware image renderer
    DevMemoryDraftModal.tsx
    icons.tsx
  lib/                    # config, PIN, EXIF, HEIC, formatting, categories
  types.ts
.github/workflows/deploy.yml
wrangler.jsonc
vite.config.ts
.env.example
```
