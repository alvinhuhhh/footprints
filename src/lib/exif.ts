import { parse } from 'exifr'
import type { PhotoMetadata } from '../types'
import { parseDate } from './format'

type ExifInput = string | Blob

function asString(value: unknown): string | undefined {
  if (typeof value === 'string') {
    const trimmed = value.trim()
    return trimmed.length ? trimmed : undefined
  }
  if (typeof value === 'number') return String(value)
  if (Array.isArray(value)) {
    const joined = value
      .map((part) => (typeof part === 'number' ? String.fromCharCode(part) : String(part)))
      .join('')
      .trim()
    return joined.length ? joined : undefined
  }
  return undefined
}

function asNumber(value: unknown): number | undefined {
  if (typeof value === 'number' && Number.isFinite(value)) return value
  if (typeof value === 'string') {
    const parsed = Number(value)
    return Number.isFinite(parsed) ? parsed : undefined
  }
  return undefined
}

function normalizeCamera(make?: string, model?: string): string | undefined {
  if (!make && !model) return undefined
  if (!make) return model
  if (!model) return make
  const makeLower = make.toLowerCase()
  if (model.toLowerCase().startsWith(makeLower)) return model
  return `${make} ${model}`
}

function normalizeTakenAt(value: unknown): string | undefined {
  if (value instanceof Date && !Number.isNaN(value.getTime())) {
    return value.toISOString()
  }
  if (typeof value === 'string') {
    const parsed = parseDate(value)
    return parsed ? parsed.toISOString() : undefined
  }
  if (typeof value === 'number') {
    const parsed = new Date(value)
    return Number.isNaN(parsed.getTime()) ? undefined : parsed.toISOString()
  }
  return undefined
}

/**
 * Read the useful subset of EXIF from a File/Blob or a URL.
 * exifr can fetch remote images directly; failures are non-fatal.
 */
export async function readPhotoMetadata(input: ExifInput): Promise<PhotoMetadata> {
  try {
    const raw = await parse(input, {
      tiff: true,
      exif: true,
      gps: true,
      makerNote: false,
      xmp: false,
      icc: false,
      iptc: false,
      jfif: false,
      ihdr: false,
    })

    if (!raw) return {}

    const takenAt =
      normalizeTakenAt(raw.DateTimeOriginal) ??
      normalizeTakenAt(raw.CreateDate) ??
      normalizeTakenAt(raw.ModifyDate) ??
      normalizeTakenAt(raw.DateTimeDigitized)

    const lat = asNumber(raw.latitude) ?? asNumber(raw.GPSLatitude)
    const lng = asNumber(raw.longitude) ?? asNumber(raw.GPSLongitude)
    const gps =
      lat !== undefined &&
      lng !== undefined &&
      lat >= -90 &&
      lat <= 90 &&
      lng >= -180 &&
      lng <= 180
        ? ([lat, lng] as [number, number])
        : undefined

    const camera = normalizeCamera(
      asString(raw.Make) ?? asString(raw.make),
      asString(raw.Model) ?? asString(raw.model),
    )

    return { takenAt, gps, camera }
  } catch {
    return {}
  }
}

export function mergePhotoMetadata(
  fromExif: PhotoMetadata,
  fallback: PhotoMetadata,
): PhotoMetadata {
  return {
    takenAt: fromExif.takenAt ?? fallback.takenAt,
    gps: fromExif.gps ?? fallback.gps,
    camera: fromExif.camera ?? fallback.camera,
  }
}
