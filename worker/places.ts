import { isValidLatLng } from '../shared/memory.ts'
import { normalizePlaceQuery, type PlaceSearchResult } from '../shared/place.ts'
import type { Env } from './env.ts'

const JSON_HEADERS = { 'Cache-Control': 'no-store', 'Content-Type': 'application/json; charset=utf-8' }

const COORD_PRECISION = 4
const NOMINATIM_REVERSE_ENDPOINT = 'https://nominatim.openstreetmap.org/reverse'
const NOMINATIM_SEARCH_ENDPOINT = 'https://nominatim.openstreetmap.org/search'
const NOMINATIM_USER_AGENT = 'Footprints/1.0 (+https://github.com/alvinhuhhh/footprints)'
const NOMINATIM_MIN_INTERVAL_MS = 1100

interface CachedPlaceRow {
  lat: number
  lng: number
  place_name: string | null
}

interface CachedSearchRow {
  results_json: string
}

interface NominatimSearchItem {
  lat?: unknown
  lon?: unknown
  display_name?: unknown
  name?: unknown
}

interface NominatimAddress {
  [key: string]: unknown
}

interface NominatimResult {
  name?: unknown
  display_name?: unknown
  address?: unknown
  error?: unknown
}

function json(value: unknown, status = 200): Response {
  return Response.json(value, { status, headers: JSON_HEADERS })
}

function roundCoord(value: number): number {
  const factor = 10 ** COORD_PRECISION
  return Math.round(value * factor) / factor
}

function normalizeCoords(lat: number, lng: number): { lat: number; lng: number; key: string } {
  const roundedLat = roundCoord(lat)
  const roundedLng = roundCoord(lng)
  return {
    lat: roundedLat,
    lng: roundedLng,
    key: `${roundedLat.toFixed(COORD_PRECISION)},${roundedLng.toFixed(COORD_PRECISION)}`,
  }
}

function nonEmptyString(value: unknown): string | undefined {
  if (typeof value !== 'string') return undefined
  const trimmed = value.trim()
  return trimmed.length ? trimmed : undefined
}

function extractPlaceName(result: NominatimResult): string | null {
  const address =
    result.address && typeof result.address === 'object'
      ? (result.address as NominatimAddress)
      : {}

  const primary =
    nonEmptyString(result.name) ??
    nonEmptyString(address.tourism) ??
    nonEmptyString(address.amenity) ??
    nonEmptyString(address.leisure) ??
    nonEmptyString(address.historic) ??
    nonEmptyString(address.natural) ??
    nonEmptyString(address.shop) ??
    nonEmptyString(address.building) ??
    nonEmptyString(address.road) ??
    nonEmptyString(address.neighbourhood) ??
    nonEmptyString(address.suburb) ??
    nonEmptyString(address.village) ??
    nonEmptyString(address.town) ??
    nonEmptyString(address.city) ??
    nonEmptyString(address.county) ??
    nonEmptyString(address.state) ??
    nonEmptyString(address.country)

  const locality =
    nonEmptyString(address.city) ??
    nonEmptyString(address.town) ??
    nonEmptyString(address.village) ??
    nonEmptyString(address.municipality) ??
    nonEmptyString(address.county) ??
    nonEmptyString(address.state) ??
    nonEmptyString(address.country)

  if (primary && locality && primary.toLowerCase() !== locality.toLowerCase()) {
    return `${primary}, ${locality}`
  }
  if (primary) return primary

  const displayName = nonEmptyString(result.display_name)
  if (displayName) {
    const firstPart = displayName.split(',')[0]?.trim()
    if (firstPart) return firstPart
  }
  return null
}

// Nominatim asks for at most one request per second. Serialize uncached lookups
// through a queue so a drawer with several new photos stays polite.
let nominatimQueue: Promise<unknown> = Promise.resolve()
let lastNominatimAt = 0

function scheduleNominatim(url: URL): Promise<Response> {
  const run = nominatimQueue.then(async () => {
    const wait = lastNominatimAt + NOMINATIM_MIN_INTERVAL_MS - Date.now()
    if (wait > 0) await new Promise((resolve) => setTimeout(resolve, wait))
    lastNominatimAt = Date.now()
    return fetch(url, {
      headers: {
        Accept: 'application/json',
        'User-Agent': NOMINATIM_USER_AGENT,
      },
      signal: AbortSignal.timeout(8000),
    })
  })
  nominatimQueue = run.then(
    () => undefined,
    () => undefined,
  )
  return run
}

function fetchNominatim(lat: number, lng: number): Promise<Response> {
  const url = new URL(NOMINATIM_REVERSE_ENDPOINT)
  url.searchParams.set('format', 'jsonv2')
  url.searchParams.set('lat', String(lat))
  url.searchParams.set('lon', String(lng))
  url.searchParams.set('zoom', '18')
  url.searchParams.set('addressdetails', '1')
  url.searchParams.set('accept-language', 'en')
  return scheduleNominatim(url)
}

async function writeCache(
  env: Env,
  key: string,
  lat: number,
  lng: number,
  placeName: string | null,
): Promise<void> {
  try {
    await env.DB.prepare(
      `INSERT INTO place_cache (coord_key, lat, lng, place_name, resolved_at)
       VALUES (?, ?, ?, ?, strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
       ON CONFLICT(coord_key) DO UPDATE SET
         lat = excluded.lat,
         lng = excluded.lng,
         place_name = excluded.place_name,
         resolved_at = excluded.resolved_at`,
    )
      .bind(key, lat, lng, placeName)
      .run()
  } catch (error) {
    console.error('Could not cache place name', error)
  }
}

function coordinateValue(value: unknown): number | null {
  if (typeof value === 'number') return Number.isFinite(value) ? value : null
  if (typeof value === 'string' && value.trim()) {
    const parsed = Number(value)
    return Number.isFinite(parsed) ? parsed : null
  }
  return null
}

function parseSearchResults(value: unknown): PlaceSearchResult[] {
  if (!Array.isArray(value)) return []
  const results: PlaceSearchResult[] = []

  for (const item of value) {
    if (!item || typeof item !== 'object') continue
    const candidate = item as NominatimSearchItem
    const lat = coordinateValue(candidate.lat)
    const lng = coordinateValue(candidate.lon)
    const placeName =
      nonEmptyString(candidate.display_name) ?? nonEmptyString(candidate.name)
    if (
      !placeName ||
      lat === null ||
      lng === null ||
      !isValidLatLng(lat, lng)
    ) {
      continue
    }
    results.push({ placeName, lat, lng })
    if (results.length >= 5) break
  }

  return results
}

function parseCachedSearchResults(value: string): PlaceSearchResult[] | null {
  try {
    const parsed = JSON.parse(value) as unknown
    if (!Array.isArray(parsed)) return null
    return parseSearchResults(parsed)
  } catch {
    return null
  }
}

async function writeSearchCache(
  env: Env,
  queryKey: string,
  query: string,
  results: PlaceSearchResult[],
): Promise<void> {
  try {
    await env.DB.prepare(
      `INSERT INTO place_search_cache (query_key, query, results_json, resolved_at)
       VALUES (?, ?, ?, strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
       ON CONFLICT(query_key) DO UPDATE SET
         query = excluded.query,
         results_json = excluded.results_json,
         resolved_at = excluded.resolved_at`,
    )
      .bind(queryKey, query, JSON.stringify(results))
      .run()
  } catch (error) {
    console.error('Could not cache place search', error)
  }
}

export async function handlePlaceSearch(request: Request, env: Env): Promise<Response> {
  const url = new URL(request.url)
  const query = url.searchParams.get('q')?.trim() ?? ''
  if (query.length < 2) {
    return json({ error: 'Enter at least two characters to search for a place.' }, 400)
  }
  if (query.length > 200) {
    return json({ error: 'Place search is too long.' }, 400)
  }

  const queryKey = normalizePlaceQuery(query)

  try {
    const cached = await env.DB.prepare(
      'SELECT results_json FROM place_search_cache WHERE query_key = ?',
    )
      .bind(queryKey)
      .first<CachedSearchRow>()

    if (cached) {
      const results = parseCachedSearchResults(cached.results_json)
      if (results !== null) {
        return json({ query, results, cached: true })
      }
    }
  } catch (error) {
    console.error('Could not read place search cache', error)
  }

  let results: PlaceSearchResult[] = []
  try {
    const endpoint = new URL(NOMINATIM_SEARCH_ENDPOINT)
    endpoint.searchParams.set('format', 'jsonv2')
    endpoint.searchParams.set('q', query)
    endpoint.searchParams.set('limit', '5')
    endpoint.searchParams.set('addressdetails', '1')
    endpoint.searchParams.set('accept-language', 'en')
    endpoint.searchParams.set('dedupe', '1')

    const response = await scheduleNominatim(endpoint)
    if (!response.ok) {
      console.error(`Nominatim search returned ${response.status}`)
      return json(
        { error: 'Place search is temporarily unavailable. Try again in a moment.' },
        502,
      )
    }
    results = parseSearchResults(await response.json())
  } catch (error) {
    console.error('Place search failed', error)
    return json(
      { error: 'Place search is temporarily unavailable. Try again in a moment.' },
      502,
    )
  }

  await writeSearchCache(env, queryKey, query, results)

  return json({ query, results, cached: false })
}

export async function handleReverseGeocode(request: Request, env: Env): Promise<Response> {
  const url = new URL(request.url)
  const latParam = url.searchParams.get('lat')?.trim() ?? ''
  const lngParam = url.searchParams.get('lng')?.trim() ?? ''
  const lat = Number(latParam)
  const lng = Number(lngParam)
  if (
    !latParam ||
    !lngParam ||
    !Number.isFinite(lat) ||
    !Number.isFinite(lng) ||
    !isValidLatLng(lat, lng)
  ) {
    return json({ error: 'Valid lat and lng query parameters are required.' }, 400)
  }

  const normalized = normalizeCoords(lat, lng)

  try {
    const cached = await env.DB.prepare(
      'SELECT lat, lng, place_name FROM place_cache WHERE coord_key = ?',
    )
      .bind(normalized.key)
      .first<CachedPlaceRow>()

    if (cached) {
      return json({
        lat: cached.lat,
        lng: cached.lng,
        placeName: cached.place_name,
        cached: true,
      })
    }
  } catch (error) {
    console.error('Could not read place cache', error)
  }

  let placeName: string | null = null

  try {
    const response = await fetchNominatim(normalized.lat, normalized.lng)
    if (!response.ok) {
      console.error(`Nominatim returned ${response.status}`)
      return json({
        lat: normalized.lat,
        lng: normalized.lng,
        placeName: null,
        cached: false,
      })
    }

    const result = (await response.json()) as NominatimResult
    placeName = extractPlaceName(result)
  } catch (error) {
    console.error('Reverse geocoding failed', error)
    return json({
      lat: normalized.lat,
      lng: normalized.lng,
      placeName: null,
      cached: false,
    })
  }

  await writeCache(env, normalized.key, normalized.lat, normalized.lng, placeName)

  return json({
    lat: normalized.lat,
    lng: normalized.lng,
    placeName,
    cached: false,
  })
}
