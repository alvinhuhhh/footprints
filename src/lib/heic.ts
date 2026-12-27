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

let conversionQueue: Promise<unknown> = Promise.resolve()

function enqueueConversion<T>(task: () => Promise<T>): Promise<T> {
  const run = conversionQueue.then(task, task)
  conversionQueue = run.catch(() => undefined)
  return run
}

function startsWith(bytes: Uint8Array, signature: number[]): boolean {
  if (bytes.length < signature.length) return false
  return signature.every((byte, index) => bytes[index] === byte)
}

/**
 * Some uploads carry a `.heic` extension while actually containing a JPEG,
 * PNG, GIF, WebP or AVIF. Those do not need the HEIF decoder and can be handed
 * to the browser with the correct MIME type instead.
 */
async function browserReadableType(blob: Blob): Promise<string | null> {
  const bytes = new Uint8Array(await blob.slice(0, 16).arrayBuffer())
  if (startsWith(bytes, [0xff, 0xd8, 0xff])) return 'image/jpeg'
  if (startsWith(bytes, [0x89, 0x50, 0x4e, 0x47])) return 'image/png'
  if (startsWith(bytes, [0x47, 0x49, 0x46, 0x38])) return 'image/gif'
  if (
    startsWith(bytes, [0x52, 0x49, 0x46, 0x46]) &&
    bytes[8] === 0x57 &&
    bytes[9] === 0x45 &&
    bytes[10] === 0x42 &&
    bytes[11] === 0x50
  ) {
    return 'image/webp'
  }
  const brand = new TextDecoder('ascii').decode(bytes.slice(4, 12))
  if (brand.startsWith('ftypavif') || brand.startsWith('ftypavis')) return 'image/avif'
  return null
}

/**
 * Convert a HEIC/HEIF blob (or URL) into a browser-renderable JPEG object URL.
 * `heic-to` is loaded lazily so the main bundle stays small and only people
 * with HEIC photos pay for the decoder. Conversions are serialized because the
 * decoder shares a single WASM worker.
 */
export async function convertHeicToObjectUrl(source: Blob | string): Promise<string> {
  let blob: Blob

  if (typeof source === 'string') {
    const response = await fetch(source)
    if (!response.ok) throw new Error(`Could not fetch HEIC (${response.status})`)
    blob = await response.blob()
  } else {
    blob = source
  }

  const readableType = await browserReadableType(blob)
  if (readableType) {
    return URL.createObjectURL(new Blob([blob], { type: readableType }))
  }

  return enqueueConversion(async () => {
    const { heicTo } = await import('heic-to/csp')
    const converted = await heicTo({
      blob,
      type: 'image/jpeg',
      quality: 0.86,
    })
    if (!converted) throw new Error('HEIC conversion returned no image')
    return URL.createObjectURL(converted)
  })
}
