import {
  clearSessionCookie,
  createSessionCookie,
  isAuthenticated,
  isPinConfigured,
  requireSession,
  verifyPin,
} from './auth.ts'
import type { Env } from './env.ts'
import { handleDeleteMemory, handleGetMemories, handleSaveMemory } from './memories.ts'
import { handleMedia, handlePhotoDelete, handlePhotoUpload } from './photos.ts'
import { handlePlaceSearch, handleReverseGeocode } from './places.ts'

const JSON_HEADERS = { 'Cache-Control': 'no-store', 'Content-Type': 'application/json; charset=utf-8' }

function json(value: unknown, status = 200, extraHeaders: HeadersInit = {}): Response {
  const headers = new Headers(JSON_HEADERS)
  new Headers(extraHeaders).forEach((value, key) => headers.set(key, value))
  return Response.json(value, { status, headers })
}

function methodNotAllowed(): Response {
  return json({ error: 'Method not allowed.' }, 405)
}

function sameOrigin(request: Request): boolean {
  const origin = request.headers.get('Origin')
  if (!origin) return true
  return origin === new URL(request.url).origin
}

async function handleUnlock(request: Request, env: Env): Promise<Response> {
  if (!sameOrigin(request)) return json({ error: 'Invalid origin.' }, 403)

  const limiter = env.AUTH_RATE_LIMITER
  if (limiter) {
    const ip = request.headers.get('CF-Connecting-IP') ?? 'local'
    const { success } = await limiter.limit({ key: `pin:${ip}` })
    if (!success) {
      return json({ error: 'Too many tries. Wait a minute, then try again.' }, 429)
    }
  }

  let body: unknown
  try {
    body = await request.json()
  } catch {
    return json({ error: 'Expected a JSON body.' }, 400)
  }

  const pin = (body as { pin?: unknown }).pin
  if (typeof pin !== 'string') return json({ error: 'Enter four digits.' }, 400)

  const result = await verifyPin(pin, env, request)
  if (result === 'unconfigured') {
    return json(
      { error: 'This deployment has no PIN configured. Set the APP_PIN_HASH secret.' },
      503,
    )
  }
  if (result !== 'ok') {
    return json({ error: 'That PIN doesn’t match. Take a breath and try again.' }, 401)
  }

  const cookie = await createSessionCookie(request, env)
  return json({ unlocked: true }, 200, { 'Set-Cookie': cookie })
}

async function handleApi(request: Request, env: Env): Promise<Response> {
  const url = new URL(request.url)
  const path = url.pathname
  const method = request.method.toUpperCase()

  if (path === '/api/auth/unlock') {
    return method === 'POST' ? handleUnlock(request, env) : methodNotAllowed()
  }

  if (path === '/api/auth/session') {
    if (method !== 'GET') return methodNotAllowed()
    return json({
      unlocked: await isAuthenticated(request, env),
      configured: isPinConfigured(env, request),
    })
  }

  if (path === '/api/auth/lock') {
    if (method !== 'POST') return methodNotAllowed()
    if (!sameOrigin(request)) return json({ error: 'Invalid origin.' }, 403)
    return json({ unlocked: false }, 200, { 'Set-Cookie': clearSessionCookie(request) })
  }

  if (path === '/api/memories') {
    const denied = await requireSession(request, env)
    if (denied) return denied
    if (method === 'GET') return handleGetMemories(env)
    if (method === 'POST') {
      if (!sameOrigin(request)) return json({ error: 'Invalid origin.' }, 403)
      return handleSaveMemory(request, env)
    }
    return methodNotAllowed()
  }

  if (path.startsWith('/api/memories/')) {
    const denied = await requireSession(request, env)
    if (denied) return denied
    if (method !== 'DELETE') return methodNotAllowed()
    if (!sameOrigin(request)) return json({ error: 'Invalid origin.' }, 403)

    let id: string
    try {
      id = decodeURIComponent(path.slice('/api/memories/'.length))
    } catch {
      return json({ error: 'Invalid memory id.' }, 400)
    }
    return handleDeleteMemory(id, env)
  }

  if (path === '/api/places') {
    const denied = await requireSession(request, env)
    if (denied) return denied
    if (method !== 'GET') return methodNotAllowed()
    return handleReverseGeocode(request, env)
  }

  if (path === '/api/places/search') {
    const denied = await requireSession(request, env)
    if (denied) return denied
    if (method !== 'GET') return methodNotAllowed()
    return handlePlaceSearch(request, env)
  }

  if (path === '/api/photos') {
    const denied = await requireSession(request, env)
    if (denied) return denied
    if (method !== 'POST') return methodNotAllowed()
    if (!sameOrigin(request)) return json({ error: 'Invalid origin.' }, 403)
    return handlePhotoUpload(request, env)
  }

  if (path.startsWith('/api/photos/')) {
    const denied = await requireSession(request, env)
    if (denied) return denied
    if (method !== 'DELETE') return methodNotAllowed()
    if (!sameOrigin(request)) return json({ error: 'Invalid origin.' }, 403)

    let key: string
    try {
      key = decodeURIComponent(path.slice('/api/photos/'.length))
    } catch {
      return json({ error: 'Invalid photo key.' }, 400)
    }
    return handlePhotoDelete(key, env)
  }

  return json({ error: 'Not found.' }, 404)
}

export default {
  async fetch(request: Request, env: Env): Promise<Response> {
    const url = new URL(request.url)

    if (url.pathname.startsWith('/api/')) {
      return handleApi(request, env)
    }

    if (url.pathname.startsWith('/media/')) {
      const denied = await requireSession(request, env)
      if (denied) return denied
      return handleMedia(request, env)
    }

    if (url.pathname.startsWith('/data/')) {
      const denied = await requireSession(request, env)
      if (denied) return denied
      return env.ASSETS.fetch(request)
    }

    return env.ASSETS.fetch(request)
  },
}
