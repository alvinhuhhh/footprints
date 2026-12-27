import type { Memory } from '../types'
import type { PlaceSearchResult } from '../../shared/place.ts'

export type { PlaceSearchResult } from '../../shared/place.ts'

export const UNAUTHORIZED_EVENT = 'footprints:unauthorized'

export class ApiError extends Error {
  status: number

  constructor(message: string, status: number) {
    super(message)
    this.name = 'ApiError'
    this.status = status
  }
}

function noteUnauthorized(response: Response): void {
  if (response.status === 401) {
    window.dispatchEvent(new Event(UNAUTHORIZED_EVENT))
  }
}

async function readError(response: Response): Promise<string> {
  try {
    const body = (await response.json()) as { error?: unknown }
    if (typeof body.error === 'string') return body.error
  } catch {
    // Fall through to a generic message.
  }
  return `Request failed (HTTP ${response.status}).`
}

export interface UnlockResult {
  ok: boolean
  message: string
}

export async function unlock(pin: string): Promise<UnlockResult> {
  try {
    const response = await fetch('/api/auth/unlock', {
      method: 'POST',
      credentials: 'same-origin',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ pin }),
    })

    if (response.ok) return { ok: true, message: '' }
    return { ok: false, message: await readError(response) }
  } catch {
    return { ok: false, message: 'Could not reach the Worker. Try again in a moment.' }
  }
}

export async function checkSession(): Promise<boolean> {
  try {
    const response = await fetch('/api/auth/session', {
      credentials: 'same-origin',
      cache: 'no-store',
    })
    if (!response.ok) return false
    const body = (await response.json()) as { unlocked?: unknown }
    return body.unlocked === true
  } catch {
    return false
  }
}

export async function lock(): Promise<void> {
  try {
    await fetch('/api/auth/lock', { method: 'POST', credentials: 'same-origin' })
  } catch {
    // A reload will ask for the PIN anyway.
  }
}

async function authorizedFetch(input: string, init: RequestInit = {}): Promise<Response> {
  const response = await fetch(input, {
    credentials: 'same-origin',
    cache: 'no-store',
    ...init,
  })
  noteUnauthorized(response)
  return response
}

export async function fetchMemories(): Promise<unknown> {
  const response = await authorizedFetch('/api/memories', {
    headers: { Accept: 'application/json' },
  })
  if (!response.ok) throw new ApiError(await readError(response), response.status)
  return response.json()
}

export interface PlaceLookup {
  lat: number
  lng: number
  placeName: string | null
}

export async function searchPlaces(query: string): Promise<PlaceSearchResult[]> {
  const params = new URLSearchParams({ q: query })
  const response = await authorizedFetch(`/api/places/search?${params.toString()}`, {
    headers: { Accept: 'application/json' },
  })
  if (!response.ok) throw new ApiError(await readError(response), response.status)
  const body = (await response.json()) as { results?: unknown }
  if (!Array.isArray(body.results)) return []
  const results: PlaceSearchResult[] = []
  for (const item of body.results) {
    if (!item || typeof item !== 'object') continue
    const candidate = item as { placeName?: unknown; lat?: unknown; lng?: unknown }
    if (
      typeof candidate.placeName !== 'string' ||
      !candidate.placeName.trim() ||
      typeof candidate.lat !== 'number' ||
      !Number.isFinite(candidate.lat) ||
      candidate.lat < -90 ||
      candidate.lat > 90 ||
      typeof candidate.lng !== 'number' ||
      !Number.isFinite(candidate.lng) ||
      candidate.lng < -180 ||
      candidate.lng > 180
    ) {
      continue
    }
    results.push({
      placeName: candidate.placeName.trim(),
      lat: candidate.lat,
      lng: candidate.lng,
    })
    if (results.length >= 5) break
  }
  return results
}

export async function fetchPlace(coords: [number, number]): Promise<PlaceLookup> {
  const params = new URLSearchParams({
    lat: String(coords[0]),
    lng: String(coords[1]),
  })
  const response = await authorizedFetch(`/api/places?${params.toString()}`, {
    headers: { Accept: 'application/json' },
  })
  if (!response.ok) throw new ApiError(await readError(response), response.status)
  const body = (await response.json()) as {
    lat?: unknown
    lng?: unknown
    placeName?: unknown
  }
  return {
    lat: typeof body.lat === 'number' ? body.lat : coords[0],
    lng: typeof body.lng === 'number' ? body.lng : coords[1],
    placeName:
      typeof body.placeName === 'string' && body.placeName.trim()
        ? body.placeName.trim()
        : null,
  }
}

export async function saveMemory(memory: Memory): Promise<void> {
  const response = await authorizedFetch('/api/memories', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(memory),
  })
  if (!response.ok) throw new ApiError(await readError(response), response.status)
}

export async function deleteMemory(id: string): Promise<void> {
  const response = await authorizedFetch(`/api/memories/${encodeURIComponent(id)}`, {
    method: 'DELETE',
  })
  if (!response.ok) throw new ApiError(await readError(response), response.status)
}

const CONTENT_TYPES: Record<string, string> = {
  webp: 'image/webp',
  jpg: 'image/jpeg',
  jpeg: 'image/jpeg',
  png: 'image/png',
  avif: 'image/avif',
  heic: 'image/heic',
  heif: 'image/heif',
}

function contentTypeFor(file: File, key: string): string {
  if (file.type) {
    if (file.type === 'image/jpg') return 'image/jpeg'
    if (file.type === 'image/heic-sequence') return 'image/heic'
    if (file.type === 'image/heif-sequence') return 'image/heif'
    return file.type
  }
  const extension = key.slice(key.lastIndexOf('.') + 1).toLowerCase()
  return CONTENT_TYPES[extension] ?? 'application/octet-stream'
}

export async function uploadPhoto(file: File, key: string): Promise<void> {
  const response = await authorizedFetch('/api/photos', {
    method: 'POST',
    headers: {
      'Content-Type': contentTypeFor(file, key),
      'X-Object-Key': key,
    },
    body: file,
  })
  if (!response.ok) throw new ApiError(await readError(response), response.status)
}
