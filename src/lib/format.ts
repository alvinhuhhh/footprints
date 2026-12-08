const dayFormatter = new Intl.DateTimeFormat('en-US', {
  day: 'numeric',
  month: 'long',
  year: 'numeric',
})

const shortDayFormatter = new Intl.DateTimeFormat('en-US', {
  day: 'numeric',
  month: 'short',
  year: 'numeric',
})

const monthFormatter = new Intl.DateTimeFormat('en-US', {
  month: 'short',
  year: 'numeric',
})

const timestampFormatter = new Intl.DateTimeFormat('en-US', {
  dateStyle: 'medium',
  timeStyle: 'short',
})

export function parseDate(value: string | undefined | null): Date | null {
  if (!value) return null
  const normalized = value.replace(
    /^(\d{4}):(\d{2}):(\d{2})[ T](\d{2}):(\d{2}):(\d{2})/,
    '$1-$2-$3T$4:$5:$6',
  )
  const date = new Date(normalized)
  return Number.isNaN(date.getTime()) ? null : date
}

export function formatMemoryDate(value: string): string {
  const date = parseDate(value)
  return date ? dayFormatter.format(date) : value
}

export function formatShortDate(value: string): string {
  const date = parseDate(value)
  return date ? shortDayFormatter.format(date) : value
}

export function formatMonth(value: string): string {
  const date = parseDate(value)
  return date ? monthFormatter.format(date) : value
}

export function formatTimestamp(value: string | undefined): string | undefined {
  const date = parseDate(value)
  return date ? timestampFormatter.format(date) : undefined
}

export function toDateInputValue(value: string | undefined): string {
  const date = parseDate(value)
  if (!date) return ''
  const year = date.getFullYear()
  const month = String(date.getMonth() + 1).padStart(2, '0')
  const day = String(date.getDate()).padStart(2, '0')
  return `${year}-${month}-${day}`
}

export function formatBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return '0 KB'
  const units = ['B', 'KB', 'MB', 'GB']
  const exponent = Math.min(Math.floor(Math.log(bytes) / Math.log(1024)), units.length - 1)
  const value = bytes / 1024 ** exponent
  return `${value >= 10 || exponent === 0 ? Math.round(value) : value.toFixed(1)} ${units[exponent]}`
}

export function formatCoord(coord: [number, number], precision = 5): string {
  const [lat, lng] = coord
  return `${lat.toFixed(precision)}, ${lng.toFixed(precision)}`
}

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

export function slugify(value: string): string {
  return (
    value
      .normalize('NFKD')
      .replace(/[\u0300-\u036f]/g, '')
      .toLowerCase()
      .trim()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-+|-+$/g, '')
      .slice(0, 64) || 'memory'
  )
}

export function fileExtension(name: string): string {
  const match = /\.([a-z0-9]+)$/i.exec(name)
  return match ? match[1].toLowerCase() : ''
}

export function fileBaseName(name: string): string {
  return name.replace(/\.[^.]+$/, '')
}
