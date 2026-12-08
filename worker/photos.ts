import type { Env } from './env.ts'

export const MAX_PHOTO_BYTES = 25 * 1024 * 1024

const PHOTO_KEY = /^photos\/\d{4}\/\d{2}\/\d{2}\/[a-z0-9-]+\/[a-z0-9-]+\.(?:webp|jpe?g|png|avif|heic|heif)$/

const CONTENT_TYPES: Record<string, string> = {
  webp: 'image/webp',
  jpg: 'image/jpeg',
  jpeg: 'image/jpeg',
  png: 'image/png',
  avif: 'image/avif',
  heic: 'image/heic',
  heif: 'image/heif',
}

function json(value: unknown, status = 200): Response {
  return Response.json(value, {
    status,
    headers: { 'Cache-Control': 'no-store', 'Content-Type': 'application/json; charset=utf-8' },
  })
}

export function isValidPhotoKey(key: string): boolean {
  return key.length > 0 && key.length <= 320 && PHOTO_KEY.test(key)
}

function extensionFor(key: string): string {
  return key.slice(key.lastIndexOf('.') + 1).toLowerCase()
}

function normalizeContentType(value: string): string {
  const type = value.split(';')[0].trim().toLowerCase()
  if (type === 'image/jpg') return 'image/jpeg'
  if (type === 'image/heic-sequence') return 'image/heic'
  if (type === 'image/heif-sequence') return 'image/heif'
  return type
}

const HEIF_TYPES = new Set(['image/heic', 'image/heif'])

export async function handlePhotoUpload(request: Request, env: Env): Promise<Response> {
  const key = request.headers.get('X-Object-Key')?.trim() ?? ''
  if (!isValidPhotoKey(key)) return json({ error: 'Invalid photo key.' }, 400)

  const declared = Number(request.headers.get('Content-Length'))
  if (!Number.isFinite(declared) || declared <= 0) {
    return json({ error: 'A Content-Length header is required.' }, 411)
  }
  if (declared > MAX_PHOTO_BYTES) {
    return json({ error: 'Photos must be 25 MB or smaller.' }, 413)
  }
  if (!request.body) return json({ error: 'Missing photo body.' }, 400)

  const expectedType = CONTENT_TYPES[extensionFor(key)]
  const actualType = normalizeContentType(request.headers.get('Content-Type') ?? '')
  const compatible =
    actualType === expectedType ||
    (HEIF_TYPES.has(expectedType) && HEIF_TYPES.has(actualType))
  if (!expectedType || !compatible) {
    return json({ error: `Expected ${expectedType ?? 'a supported image type'}.` }, 415)
  }

  try {
    await env.PHOTOS.put(key, request.body, {
      httpMetadata: {
        contentType: expectedType,
        cacheControl: 'private, max-age=31536000, immutable',
      },
      customMetadata: {
        uploadedAt: new Date().toISOString(),
      },
    })

    return json({ key, src: `/media/${key}`, bytes: declared })
  } catch (error) {
    console.error('Could not upload photo', error)
    return json({ error: 'Could not store the photo in R2.' }, 500)
  }
}

export async function handleMedia(request: Request, env: Env): Promise<Response> {
  const url = new URL(request.url)
  let key: string
  try {
    key = decodeURIComponent(url.pathname.slice('/media/'.length))
  } catch {
    return new Response('Not found', { status: 404 })
  }

  if (!isValidPhotoKey(key)) return new Response('Not found', { status: 404 })

  const object = await env.PHOTOS.get(key)
  if (!object) return new Response('Not found', { status: 404 })

  const headers = new Headers()
  headers.set('Content-Type', object.httpMetadata?.contentType ?? 'application/octet-stream')
  headers.set('Content-Length', String(object.size))
  headers.set('Cache-Control', 'private, max-age=604800')
  headers.set('X-Content-Type-Options', 'nosniff')
  headers.set('Content-Disposition', 'inline')
  if (object.httpEtag) headers.set('ETag', object.httpEtag)

  return new Response(request.method === 'HEAD' ? null : object.body, { headers })
}

export async function handlePhotoDelete(key: string, env: Env): Promise<Response> {
  if (!isValidPhotoKey(key)) return json({ error: 'Invalid photo key.' }, 400)

  await env.PHOTOS.delete(key)
  return json({ ok: true, key })
}
