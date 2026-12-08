import type { Env } from './env.ts'
import { isDevelopment } from './env.ts'

export const SESSION_COOKIE = 'fp_session'
export const PIN_LENGTH = 4
const PIN_PATTERN = /^\d{4}$/
const SESSION_TTL_MS = 12 * 60 * 60 * 1000
const DEV_SESSION_SECRET = 'footprints-local-dev-session-secret'
const DEV_PIN = '0000'

const encoder = new TextEncoder()

function hex(bytes: ArrayBuffer): string {
  return Array.from(new Uint8Array(bytes))
    .map((byte) => byte.toString(16).padStart(2, '0'))
    .join('')
}

function constantTimeEqual(a: string, b: string): boolean {
  if (a.length !== b.length) return false
  let mismatch = 0
  for (let i = 0; i < a.length; i += 1) {
    mismatch |= a.charCodeAt(i) ^ b.charCodeAt(i)
  }
  return mismatch === 0
}

async function sha256Hex(value: string): Promise<string> {
  return hex(await crypto.subtle.digest('SHA-256', encoder.encode(value)))
}

async function hmacHex(secret: string, value: string): Promise<string> {
  const key = await crypto.subtle.importKey(
    'raw',
    encoder.encode(secret),
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign'],
  )
  return hex(await crypto.subtle.sign('HMAC', key, encoder.encode(value)))
}

function sessionSecret(env: Env, request: Request): string {
  return env.SESSION_SECRET || (isDevelopment(env, request) ? DEV_SESSION_SECRET : '')
}

export function isPinConfigured(env: Env, request: Request): boolean {
  return Boolean(env.APP_PIN_HASH) || isDevelopment(env, request)
}

export async function verifyPin(
  pin: string,
  env: Env,
  request: Request,
): Promise<'ok' | 'invalid' | 'unconfigured'> {
  if (!PIN_PATTERN.test(pin) || pin.length !== PIN_LENGTH) return 'invalid'

  if (!env.APP_PIN_HASH) {
    if (!isDevelopment(env, request)) return 'unconfigured'
    return pin === DEV_PIN ? 'ok' : 'invalid'
  }

  const entered = await sha256Hex(pin)
  return constantTimeEqual(entered, env.APP_PIN_HASH.trim().toLowerCase()) ? 'ok' : 'invalid'
}

export function parseCookie(request: Request, name: string): string {
  const header = request.headers.get('Cookie') ?? ''
  for (const part of header.split(';')) {
    const separator = part.indexOf('=')
    if (separator < 0) continue
    if (part.slice(0, separator).trim() === name) {
      return part.slice(separator + 1).trim()
    }
  }
  return ''
}

export async function isAuthenticated(request: Request, env: Env): Promise<boolean> {
  const secret = sessionSecret(env, request)
  if (!secret) return false

  const token = parseCookie(request, SESSION_COOKIE)
  const [payload, signature] = token.split('.')
  if (!payload || !signature) return false

  const expected = await hmacHex(secret, payload)
  if (!constantTimeEqual(signature, expected)) return false

  const expiresAt = Number(payload.replace(/^v1:/, ''))
  return Number.isFinite(expiresAt) && expiresAt > Date.now()
}

export async function createSessionCookie(request: Request, env: Env): Promise<string> {
  const secret = sessionSecret(env, request)
  if (!secret) throw new Error('SESSION_SECRET is not configured')

  const payload = `v1:${Date.now() + SESSION_TTL_MS}`
  const signature = await hmacHex(secret, payload)
  const secure = new URL(request.url).protocol === 'https:' ? '; Secure' : ''

  // No Max-Age: the cookie is scoped to the browser session.
  return `${SESSION_COOKIE}=${payload}.${signature}; Path=/; HttpOnly; SameSite=Strict${secure}`
}

export function clearSessionCookie(request: Request): string {
  const secure = new URL(request.url).protocol === 'https:' ? '; Secure' : ''
  return `${SESSION_COOKIE}=; Path=/; HttpOnly; SameSite=Strict; Max-Age=0${secure}`
}

export async function requireSession(request: Request, env: Env): Promise<Response | null> {
  if (await isAuthenticated(request, env)) return null
  return Response.json(
    { error: 'Enter the PIN to continue.' },
    { status: 401, headers: { 'Cache-Control': 'no-store' } },
  )
}
