/** Extensions that browsers commonly fail to render natively. */
const HEIC_PATTERN = /\.(?:heic|heif)(?:[?#]|$)/i

export function isHeicSource(src: string): boolean {
  return HEIC_PATTERN.test(src)
}

export function isHeicFile(file: File): boolean {
  return (
    HEIC_PATTERN.test(file.name) ||
    file.type === 'image/heic' ||
    file.type === 'image/heif' ||
    file.type === 'image/heic-sequence' ||
    file.type === 'image/heif-sequence'
  )
}

/**
 * Convert a HEIC/HEIF blob (or URL) into a browser-renderable JPEG object URL.
 * heic2any is loaded lazily so the main bundle stays small and only people with
 * HEIC photos pay for the decoder.
 */
export async function convertHeicToObjectUrl(source: Blob | string): Promise<string> {
  const { default: heic2any } = await import('heic2any')
  let blob: Blob

  if (typeof source === 'string') {
    const response = await fetch(source)
    if (!response.ok) throw new Error(`Could not fetch HEIC (${response.status})`)
    blob = await response.blob()
  } else {
    blob = source
  }

  const converted = await heic2any({
    blob,
    toType: 'image/jpeg',
    quality: 0.86,
  })

  const result = Array.isArray(converted) ? converted[0] : converted
  if (!result) throw new Error('HEIC conversion returned no image')
  return URL.createObjectURL(result)
}
