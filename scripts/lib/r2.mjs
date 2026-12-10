// R2 object helpers for the post-cutover photo cleanup.
//
// Uses the Cloudflare REST API so the existing CLOUDFLARE_API_TOKEN /
// CLOUDFLARE_ACCOUNT_ID can be used without S3 credentials:
//   GET    /accounts/{id}/r2/buckets/{bucket}/objects?prefix=...
//   DELETE /accounts/{id}/r2/buckets/{bucket}/objects   (bulk, max 1000 keys)
//
// Deletion is limited to keys that match the app's exact photo-key shape, so
// stray objects under photos/ are reported but never removed automatically.

import { mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'

const DEFAULT_API_BASE = 'https://api.cloudflare.com/client/v4'
const EXTERNAL_SRC = /^(?:https?:|data:|blob:)/i

// Keep in sync with worker/photos.ts (PHOTO_KEY).
const PHOTO_KEY = /^photos\/\d{4}\/\d{2}\/\d{2}\/[a-z0-9-]+\/[a-z0-9-]+\.(?:webp|jpe?g|png|avif|heic|heif)$/

export function referencedR2Keys(memories) {
  const keys = new Set()

  for (const memory of memories) {
    for (const photo of memory.photos) {
      const src = photo.src
      if (EXTERNAL_SRC.test(src)) continue

      if (src.startsWith('/')) {
        // Memories normally store raw R2 keys, but accept legacy /media/<key>.
        if (src.startsWith('/media/')) {
          try {
            keys.add(decodeURIComponent(src.slice('/media/'.length)).replace(/^\/+/, ''))
          } catch {
            // Ignore malformed percent-encoding; it cannot be a valid key.
          }
        }
        continue
      }

      keys.add(src.replace(/^\/+/, ''))
    }
  }

  return keys
}

export function classifyOrphans(objects, referenced) {
  const objectKeys = new Set(objects.map((object) => object.key))
  const orphans = objects.filter((object) => !referenced.has(object.key))

  return {
    deletable: orphans.filter((object) => PHOTO_KEY.test(object.key)),
    unrecognized: orphans.filter((object) => !PHOTO_KEY.test(object.key)),
    missingReferenced: [...referenced]
      .filter((key) => key.startsWith('photos/') && !objectKeys.has(key))
      .sort(),
  }
}

export function formatBytes(bytes) {
  if (!Number.isFinite(bytes)) return '?'

  const units = ['B', 'KB', 'MB', 'GB']
  let value = bytes
  let unit = 0
  while (value >= 1024 && unit < units.length - 1) {
    value /= 1024
    unit += 1
  }

  return `${value.toFixed(unit === 0 || value >= 10 ? 0 : 1)} ${units[unit]}`
}

function objectsUrl({ apiBase = DEFAULT_API_BASE, accountId, bucket }) {
  return `${apiBase}/accounts/${encodeURIComponent(accountId)}/r2/buckets/${encodeURIComponent(bucket)}/objects`
}

async function errorFor(response) {
  try {
    const body = await response.json()
    const detail = body?.errors
      ?.map((error) => error.message)
      .filter(Boolean)
      .join('; ')
    if (detail) return detail
  } catch {
    // Fall through to the status line.
  }

  return `HTTP ${response.status} ${response.statusText}`.trim()
}

export async function listR2Objects({ accountId, apiToken, bucket, prefix, apiBase }) {
  const objects = []
  let cursor

  do {
    const url = new URL(objectsUrl({ apiBase, accountId, bucket }))
    url.searchParams.set('prefix', prefix)
    url.searchParams.set('per_page', '1000')
    if (cursor) url.searchParams.set('cursor', cursor)

    const response = await fetch(url, {
      headers: { Authorization: `Bearer ${apiToken}` },
    })

    if (!response.ok) {
      throw new Error(`Could not list R2 objects: ${await errorFor(response)}`)
    }

    const body = await response.json()
    if (!body.success) {
      throw new Error(
        `Could not list R2 objects: ${body.errors?.map((error) => error.message).join('; ') ?? 'unknown error'}`,
      )
    }

    objects.push(...(Array.isArray(body.result) ? body.result : []))

    const info = body.result_info ?? {}
    if (info.is_truncated) {
      if (!info.cursor) throw new Error('R2 returned a truncated list without a cursor.')
      cursor = info.cursor
    } else {
      cursor = undefined
    }
  } while (cursor)

  return objects
}

export async function deleteR2Objects({ accountId, apiToken, bucket, apiBase }, keys) {
  const errors = []

  for (let index = 0; index < keys.length; index += 1000) {
    const chunk = keys.slice(index, index + 1000)

    const response = await fetch(objectsUrl({ apiBase, accountId, bucket }), {
      method: 'DELETE',
      headers: {
        Authorization: `Bearer ${apiToken}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify(chunk),
    })

    let body = null
    try {
      body = await response.json()
    } catch {
      // The status/error handling below covers a non-JSON response.
    }

    if (!response.ok) {
      errors.push(
        body?.errors?.map((error) => error.message).join('; ') ??
          `HTTP ${response.status} ${response.statusText}`.trim(),
      )
      continue
    }

    if (!body?.success) {
      errors.push(
        body?.errors?.map((error) => error.message).join('; ') ??
          'R2 reported a failed delete',
      )
    }
  }

  return { errors }
}

export function writeOrphanManifest(manifest, directory = 'backup') {
  mkdirSync(directory, { recursive: true })

  const stamp = manifest.generatedAt.replace(/[:.]/g, '-')
  const path = join(directory, `orphaned-photos-${stamp}.json`)
  writeFileSync(path, `${JSON.stringify(manifest, null, 2)}\n`, 'utf8')
  return path
}
