const rawR2Url = import.meta.env.VITE_R2_PUBLIC_URL?.trim() ?? ''
const rawPinHash = import.meta.env.VITE_APP_PIN_HASH?.trim().toLowerCase() ?? ''

/** Public R2 base URL without a trailing slash. Empty when not configured. */
export const R2_PUBLIC_URL = rawR2Url.replace(/\/+$/, '')

/** Hex SHA-256 of the 4-digit PIN. Empty means "dev fallback only". */
export const APP_PIN_HASH = rawPinHash

export const IS_DEV = import.meta.env.DEV

export const DEV_FALLBACK_PIN = '0000'

export const MAP_TILE_URL = 'https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png'

export const MAP_ATTRIBUTION =
  '&copy; <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noreferrer">OpenStreetMap</a> contributors'

/**
 * Resolve a photo path. Absolute URLs and data/blob URLs are returned unchanged;
 * everything else is joined to the public R2 base URL.
 */
export function resolvePhotoSrc(src: string): string {
  if (!src) return ''
  if (/^(?:https?:|data:|blob:)/i.test(src)) return src

  // App-local absolute paths (for sample/demo assets) stay on this origin.
  // R2 object keys should be relative, e.g. "photos/2026/05/12/paris/01.webp".
  if (src.startsWith('/')) return src

  const path = src.replace(/^\/+/, '')
  return R2_PUBLIC_URL ? `${R2_PUBLIC_URL}/${path}` : `/${path}`
}

export function r2ObjectUrl(key: string): string {
  return resolvePhotoSrc(key)
}
