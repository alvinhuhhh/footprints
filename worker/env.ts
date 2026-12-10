export interface RateLimiter {
  limit(options: { key: string; delta?: number }): Promise<{ success: boolean }>
}

export interface Env {
  ASSETS: Fetcher
  PHOTOS: R2Bucket
  DB: D1Database
  APP_PIN_HASH?: string
  SESSION_SECRET?: string
  ENVIRONMENT?: string
  AUTH_RATE_LIMITER?: RateLimiter
}

export function isDevelopment(env: Env, request?: Request): boolean {
  if ((env.ENVIRONMENT ?? 'production') !== 'production') return true
  if (!request) return false
  const host = new URL(request.url).hostname
  return host === 'localhost' || host === '127.0.0.1' || host === '[::1]'
}
