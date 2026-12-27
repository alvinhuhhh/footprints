import { useEffect, useState } from 'react'
import { fetchPlace, searchPlaces } from './api'
import type { PlaceSearchResult } from './api'
import { normalizePlaceQuery } from '../../shared/place.ts'

const PLACE_PRECISION = 4

const placeCache = new Map<string, string | null>()
const pendingRequests = new Map<string, Promise<string | null>>()
const searchCache = new Map<string, PlaceSearchResult[]>()
const pendingSearches = new Map<string, Promise<PlaceSearchResult[]>>()

export async function searchPlaceNames(query: string): Promise<PlaceSearchResult[]> {
  const trimmed = query.trim()
  const key = normalizePlaceQuery(trimmed)
  const cached = searchCache.get(key)
  if (cached) return cached

  const existing = pendingSearches.get(key)
  if (existing) return existing

  const request = searchPlaces(trimmed)
    .then((results) => {
      searchCache.set(key, results)
      return results
    })
    .finally(() => {
      pendingSearches.delete(key)
    })

  pendingSearches.set(key, request)
  return request
}

function roundCoord(value: number): number {
  const factor = 10 ** PLACE_PRECISION
  return Math.round(value * factor) / factor
}

export function placeKey(coords: [number, number]): string {
  const lat = roundCoord(coords[0])
  const lng = roundCoord(coords[1])
  return `${lat.toFixed(PLACE_PRECISION)},${lng.toFixed(PLACE_PRECISION)}`
}

/**
 * Resolve a coordinate pair to a cached place name. Returns null when no place
 * name is available, so the UI can fall back to the coordinates.
 */
export async function resolvePlaceName(coords: [number, number]): Promise<string | null> {
  const key = placeKey(coords)
  if (placeCache.has(key)) return placeCache.get(key) ?? null

  const existing = pendingRequests.get(key)
  if (existing) return existing

  const request = fetchPlace(coords)
    .then((result) => {
      const name = result.placeName?.trim() || null
      placeCache.set(key, name)
      return name
    })
    .catch((error) => {
      console.error('Could not look up place name', error)
      return null
    })
    .finally(() => {
      pendingRequests.delete(key)
    })

  pendingRequests.set(key, request)
  return request
}

/**
 * Loading state is represented by `undefined`; `null` means the lookup finished
 * and no place name was found, so callers should show coordinates instead.
 */
export function usePlaceName(
  coords: [number, number] | null | undefined,
): string | null | undefined {
  const lat = coords?.[0]
  const lng = coords?.[1]
  const key =
    lat !== undefined && lng !== undefined ? placeKey([lat, lng]) : null

  const [state, setState] = useState<{
    key: string | null
    value: string | null | undefined
  }>(() => ({
    key,
    value: key && placeCache.has(key) ? (placeCache.get(key) ?? null) : undefined,
  }))

  useEffect(() => {
    if (lat === undefined || lng === undefined || !key) return
    if (placeCache.has(key)) return

    let active = true
    const timer = window.setTimeout(() => {
      void resolvePlaceName([lat, lng]).then((name) => {
        if (active) setState({ key, value: name })
      })
    }, 200)
    return () => {
      active = false
      window.clearTimeout(timer)
    }
  }, [key, lat, lng])

  if (!key) return undefined
  if (state.key === key) return state.value
  if (placeCache.has(key)) return placeCache.get(key) ?? null
  return undefined
}
