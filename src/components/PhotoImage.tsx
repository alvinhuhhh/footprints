import { useCallback, useEffect, useRef, useState } from 'react'
import { convertHeicToObjectUrl, isHeicSource } from '../lib/heic'
import { Icon } from './icons'

type ImageStatus = 'loading' | 'ready' | 'converting' | 'error'

interface PhotoImageProps {
  src: string
  alt: string
  className?: string
  sizes?: string
  eager?: boolean
  /** Blob URLs lose their extension, so callers can force HEIC handling. */
  forceHeic?: boolean
}

/**
 * Renders a photo, transparently converting HEIC/HEIF to JPEG with heic2any
 * when the browser cannot display it natively. The inner component is keyed by
 * src, so switching photos starts from a clean state.
 */
export function PhotoImage(props: PhotoImageProps) {
  const key = `${props.src}|${props.forceHeic ? 'heic' : 'auto'}`
  return <PhotoImageFrame key={key} {...props} />
}

function PhotoImageFrame({
  src,
  alt,
  className,
  sizes,
  eager = false,
  forceHeic = false,
}: PhotoImageProps) {
  const heic = forceHeic || isHeicSource(src)
  const [displaySrc, setDisplaySrc] = useState(src)
  const [status, setStatus] = useState<ImageStatus>(src ? 'loading' : 'error')
  const [converted, setConverted] = useState(false)
  const conversionStarted = useRef(false)
  const loaded = useRef(false)
  const objectUrl = useRef<string | null>(null)
  const mounted = useRef(true)

  useEffect(() => {
    mounted.current = true
    return () => {
      mounted.current = false
      if (objectUrl.current) {
        URL.revokeObjectURL(objectUrl.current)
        objectUrl.current = null
      }
    }
  }, [])

  const convert = useCallback(async () => {
    if (conversionStarted.current || !src) return
    conversionStarted.current = true
    setStatus('converting')
    try {
      const url = await convertHeicToObjectUrl(src)
      if (!mounted.current) {
        URL.revokeObjectURL(url)
        return
      }
      objectUrl.current = url
      setConverted(true)
      setDisplaySrc(url)
      setStatus('loading')
    } catch (error) {
      console.error('HEIC conversion failed', error)
      if (mounted.current) setStatus('error')
    }
  }, [src])

  // Some browsers neither decode HEIC nor reliably fire `error`. Give native
  // rendering a moment, then fall back to the WASM decoder.
  useEffect(() => {
    if (!heic) return
    const timer = window.setTimeout(() => {
      if (!loaded.current && !conversionStarted.current) void convert()
    }, 3000)
    return () => window.clearTimeout(timer)
  }, [heic, convert])

  function handleError() {
    if (heic && !conversionStarted.current) {
      void convert()
      return
    }
    setStatus('error')
  }

  return (
    <div className={`photo-image ${className ?? ''}`} data-status={status}>
      {displaySrc && status !== 'error' ? (
        <img
          src={displaySrc}
          alt={alt}
          sizes={sizes}
          loading={eager ? 'eager' : 'lazy'}
          decoding="async"
          onLoad={() => {
            loaded.current = true
            setStatus('ready')
          }}
          onError={handleError}
        />
      ) : null}

      {status === 'loading' ? <span className="photo-image__skeleton" aria-hidden="true" /> : null}

      {status === 'converting' ? (
        <span className="photo-image__status" role="status">
          <span className="spinner" aria-hidden="true" />
          Converting HEIC…
        </span>
      ) : null}

      {converted && status !== 'error' ? (
        <span className="photo-image__badge">HEIC → JPEG</span>
      ) : null}

      {status === 'error' ? (
        <span className="photo-image__fallback">
          <Icon name="image" size={22} />
          <span>Photo preview unavailable</span>
          {heic ? <small>HEIC could not be decoded in this browser.</small> : null}
        </span>
      ) : null}
    </div>
  )
}
