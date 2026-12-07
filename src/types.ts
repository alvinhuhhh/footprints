export type MemoryCategory = 'date' | 'trip' | 'wishlist'

export type CategoryFilter = 'all' | MemoryCategory

export interface MemoryPhoto {
  /** Absolute URL, or a path relative to VITE_R2_PUBLIC_URL */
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
  polyline?: [number, number][]
  photos?: MemoryPhoto[]
}

export interface PhotoMetadata {
  takenAt?: string
  gps?: [number, number]
  camera?: string
}

export type LatLngTuple = [number, number]
