export type MemoryCategory = 'date' | 'trip' | 'wishlist'

export type CategoryFilter = 'all' | MemoryCategory

export interface MemoryPhoto {
  /** Absolute URL, or an R2 object key resolved through the private /media route. */
  src: string
  caption?: string
  /** ISO timestamp, usually from EXIF DateTimeOriginal */
  takenAt?: string
  gps?: [number, number]
  camera?: string
}

export interface Memory {
  id: string
  title: string
  /** ISO date (YYYY-MM-DD) */
  date: string
  category: MemoryCategory
  coords: [number, number]
  story: string
  photos?: MemoryPhoto[]
}

export interface PhotoMetadata {
  takenAt?: string
  gps?: [number, number]
  camera?: string
}

export type LatLngTuple = [number, number]

export const MEMORY_CATEGORIES: MemoryCategory[] = ['date', 'trip', 'wishlist']

const VALID_CATEGORIES = new Set<MemoryCategory>(MEMORY_CATEGORIES)

export function isValidLatLng(lat: number, lng: number): boolean {
  return (
    Number.isFinite(lat) &&
    Number.isFinite(lng) &&
    lat >= -90 &&
    lat <= 90 &&
    lng >= -180 &&
    lng <= 180
  )
}

export function isLatLngTuple(value: unknown): value is LatLngTuple {
  return (
    Array.isArray(value) &&
    value.length === 2 &&
    typeof value[0] === 'number' &&
    typeof value[1] === 'number' &&
    isValidLatLng(value[0], value[1])
  )
}

export function toPhoto(value: unknown): MemoryPhoto | null {
  if (!value || typeof value !== 'object') return null
  const candidate = value as Record<string, unknown>
  if (typeof candidate.src !== 'string' || !candidate.src.trim()) return null

  const photo: MemoryPhoto = { src: candidate.src }
  if (typeof candidate.caption === 'string') photo.caption = candidate.caption
  if (typeof candidate.takenAt === 'string') photo.takenAt = candidate.takenAt
  if (typeof candidate.camera === 'string') photo.camera = candidate.camera
  if (isLatLngTuple(candidate.gps)) photo.gps = candidate.gps
  return photo
}

export function toMemory(value: unknown): Memory | null {
  if (!value || typeof value !== 'object') return null
  const candidate = value as Record<string, unknown>

  if (typeof candidate.id !== 'string' || !candidate.id.trim()) return null
  if (typeof candidate.title !== 'string' || !candidate.title.trim()) return null
  if (typeof candidate.date !== 'string' || !candidate.date.trim()) return null
  if (typeof candidate.category !== 'string') return null
  if (!VALID_CATEGORIES.has(candidate.category as MemoryCategory)) return null
  if (!isLatLngTuple(candidate.coords)) return null

  const memory: Memory = {
    id: candidate.id,
    title: candidate.title,
    date: candidate.date,
    category: candidate.category as MemoryCategory,
    coords: candidate.coords,
    story: typeof candidate.story === 'string' ? candidate.story : '',
  }

  if (Array.isArray(candidate.photos)) {
    const photos = candidate.photos
      .map(toPhoto)
      .filter((photo): photo is MemoryPhoto => photo !== null)
    if (photos.length) memory.photos = photos
  }

  return memory
}

export function sortMemories(memories: Memory[]): Memory[] {
  return [...memories].sort((a, b) => {
    const timeA = new Date(a.date).getTime()
    const timeB = new Date(b.date).getTime()
    if (Number.isNaN(timeA) || Number.isNaN(timeB)) return a.date.localeCompare(b.date)
    return timeA - timeB
  })
}

export function parseMemories(value: unknown): Memory[] {
  if (!Array.isArray(value)) throw new Error('Memories payload must be an array.')
  return sortMemories(
    value.map(toMemory).filter((memory): memory is Memory => memory !== null),
  )
}
