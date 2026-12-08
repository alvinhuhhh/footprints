export const IS_DEV = import.meta.env.DEV

export const MAP_TILE_URL = 'https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png'

export const MAP_ATTRIBUTION =
  '&copy; <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noreferrer">OpenStreetMap</a> contributors'

/**
 * Resolve a photo path. Absolute URLs and data/blob URLs are returned unchanged;
 * app-local absolute paths stay on this origin; R2 object keys are served
 * privately through the Worker's /media route.
 */
export function resolvePhotoSrc(src: string): string {
  if (!src) return ''
  if (/^(?:https?:|data:|blob:)/i.test(src)) return src

  // App-local absolute paths (for sample/demo assets) stay on this origin.
  if (src.startsWith('/')) return src

  const path = src.replace(/^\/+/, '')
  return `/media/${path}`
}
