// Migration-only validation helpers.
//
// This mirrors shared/memory.ts, but throws on invalid or unknown data instead
// of silently dropping it. A bad export must stop the migration, never lose a
// memory or a photo field along the way.

export const MEMORY_CATEGORIES = ['date', 'trip', 'wishlist']

const CATEGORIES = new Set(MEMORY_CATEGORIES)
const MEMORY_KEYS = new Set(['id', 'title', 'date', 'category', 'coords', 'story', 'photos'])
const PHOTO_KEYS = new Set(['src', 'caption', 'takenAt', 'gps', 'camera'])

function fail(label, message) {
  throw new Error(`${label}: ${message}`)
}

function assertObject(value, label) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    fail(label, 'expected an object')
  }
}

function assertKeys(value, allowed, label) {
  for (const key of Object.keys(value)) {
    if (!allowed.has(key)) {
      fail(label, `unexpected field "${key}" — refusing to drop it silently`)
    }
  }
}

function assertString(value, label, { optional = false, nonEmpty = false } = {}) {
  if (value === undefined && optional) return undefined
  if (typeof value !== 'string') fail(label, 'expected a string')
  if (nonEmpty && !value.trim()) fail(label, 'expected a non-empty string')
  if (value.includes('\u0000')) fail(label, 'contains a NUL byte')
  return value
}

export function isValidLatLng(lat, lng) {
  return (
    Number.isFinite(lat) &&
    Number.isFinite(lng) &&
    lat >= -90 &&
    lat <= 90 &&
    lng >= -180 &&
    lng <= 180
  )
}

function normalizeCoords(value, label) {
  if (!Array.isArray(value) || value.length !== 2) {
    fail(label, 'expected a [lat, lng] tuple')
  }
  const [lat, lng] = value
  if (!isValidLatLng(lat, lng)) fail(label, 'coordinates are out of range')
  return [lat, lng]
}

function normalizePhoto(value, label) {
  assertObject(value, label)
  assertKeys(value, PHOTO_KEYS, label)

  const photo = { src: assertString(value.src, `${label}.src`, { nonEmpty: true }) }
  if (value.caption !== undefined) {
    photo.caption = assertString(value.caption, `${label}.caption`)
  }
  if (value.takenAt !== undefined) {
    photo.takenAt = assertString(value.takenAt, `${label}.takenAt`)
  }
  if (value.gps !== undefined) {
    photo.gps = normalizeCoords(value.gps, `${label}.gps`)
  }
  if (value.camera !== undefined) {
    photo.camera = assertString(value.camera, `${label}.camera`)
  }
  return photo
}

export function normalizeMemory(value, label = 'memory') {
  assertObject(value, label)
  assertKeys(value, MEMORY_KEYS, label)

  const memory = {
    id: assertString(value.id, `${label}.id`, { nonEmpty: true }),
    title: assertString(value.title, `${label}.title`, { nonEmpty: true }),
    date: assertString(value.date, `${label}.date`, { nonEmpty: true }),
    category: value.category,
    coords: normalizeCoords(value.coords, `${label}.coords`),
    story: value.story === undefined ? '' : assertString(value.story, `${label}.story`),
    photos: [],
  }

  if (!CATEGORIES.has(memory.category)) {
    fail(`${label}.category`, `expected one of ${MEMORY_CATEGORIES.join(', ')}`)
  }

  if (value.photos !== undefined) {
    if (!Array.isArray(value.photos)) fail(`${label}.photos`, 'expected an array')
    memory.photos = value.photos.map((photo, index) =>
      normalizePhoto(photo, `${label}.photos[${index}]`),
    )
  }

  return memory
}

export function normalizeMemories(value) {
  if (!Array.isArray(value)) fail('payload', 'expected an array of memories')

  const memories = value.map((memory, index) =>
    normalizeMemory(memory, `memories[${index}]`),
  )

  const seen = new Set()
  for (const memory of memories) {
    if (seen.has(memory.id)) fail(`memories[${memory.id}]`, 'duplicate id')
    seen.add(memory.id)
  }

  // Deterministic order keeps generated SQL stable between runs.
  return memories.sort((a, b) => a.id.localeCompare(b.id))
}

export function sqlString(value) {
  return `'${value.replaceAll("'", "''")}'`
}

function sqlNullableString(value) {
  return value === undefined ? 'NULL' : sqlString(value)
}

function sqlNumber(value) {
  if (!Number.isFinite(value)) fail('number', `expected a finite number, got ${value}`)
  return String(value)
}

export function memoryUpsertSql(memory) {
  return `INSERT INTO memories (id, title, date, category, lat, lng, story)
VALUES (${sqlString(memory.id)}, ${sqlString(memory.title)}, ${sqlString(memory.date)}, ${sqlString(memory.category)}, ${sqlNumber(memory.coords[0])}, ${sqlNumber(memory.coords[1])}, ${sqlString(memory.story)})
ON CONFLICT(id) DO UPDATE SET
  title = excluded.title,
  date = excluded.date,
  category = excluded.category,
  lat = excluded.lat,
  lng = excluded.lng,
  story = excluded.story,
  updated_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now');`
}

export function memoryPhotoDeleteSql(memoryId) {
  return `DELETE FROM memory_photos WHERE memory_id = ${sqlString(memoryId)};`
}

export function photoInsertSql(memoryId, photo, position) {
  const lat = photo.gps ? sqlNumber(photo.gps[0]) : 'NULL'
  const lng = photo.gps ? sqlNumber(photo.gps[1]) : 'NULL'

  return `INSERT INTO memory_photos (memory_id, position, src, caption, taken_at, lat, lng, camera)
VALUES (${sqlString(memoryId)}, ${position}, ${sqlString(photo.src)}, ${sqlNullableString(photo.caption)}, ${sqlNullableString(photo.takenAt)}, ${lat}, ${lng}, ${sqlNullableString(photo.camera)});`
}
