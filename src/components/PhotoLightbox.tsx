import { useEffect, useRef } from 'react'
import { resolvePhotoSrc } from '../lib/config'
import type { MemoryPhoto } from '../types'
import { PhotoImage } from './PhotoImage'
import { Icon } from './icons'

interface PhotoLightboxProps {
  photos: MemoryPhoto[]
  index: number
  onClose: () => void
  onIndexChange: (index: number) => void
}

export function PhotoLightbox({ photos, index, onClose, onIndexChange }: PhotoLightboxProps) {
  const photo = photos[index]
  const rootRef = useRef<HTMLDivElement>(null)
  const closeButton = useRef<HTMLButtonElement>(null)
  const hasMultiple = photos.length > 1

  // Move focus into the dialog, hide the app from assistive tech, and restore
  // focus to the photo trigger when the lightbox closes.
  useEffect(() => {
    const opener = document.activeElement instanceof HTMLElement ? document.activeElement : null
    closeButton.current?.focus()
    const appRoot = document.getElementById('root')
    if (appRoot) {
      appRoot.setAttribute('inert', '')
      appRoot.setAttribute('aria-hidden', 'true')
    }
    return () => {
      if (appRoot) {
        appRoot.removeAttribute('inert')
        appRoot.removeAttribute('aria-hidden')
      }
      if (opener?.isConnected) opener.focus()
    }
  }, [])

  useEffect(() => {
    function handleKey(event: KeyboardEvent) {
      if (event.key === 'Escape') {
        event.preventDefault()
        event.stopPropagation()
        onClose()
        return
      }

      if (event.key === 'ArrowLeft' || event.key === 'ArrowRight') {
        event.preventDefault()
        event.stopPropagation()
        if (!hasMultiple) return
        const delta = event.key === 'ArrowLeft' ? -1 : 1
        onIndexChange((index + delta + photos.length) % photos.length)
        return
      }

      if (event.key === 'Tab') {
        const container = rootRef.current
        if (!container) return
        const focusables = Array.from(
          container.querySelectorAll<HTMLElement>(
            'button:not([disabled]), a[href], input, select, textarea, [tabindex]:not([tabindex="-1"])',
          ),
        )
        if (!focusables.length) return
        const first = focusables[0]
        const last = focusables[focusables.length - 1]
        const active = document.activeElement
        if (event.shiftKey) {
          if (active === first || !container.contains(active)) {
            event.preventDefault()
            event.stopPropagation()
            last.focus()
          }
        } else if (active === last || !container.contains(active)) {
          event.preventDefault()
          event.stopPropagation()
          first.focus()
        }
      }
    }

    window.addEventListener('keydown', handleKey, true)
    return () => window.removeEventListener('keydown', handleKey, true)
  }, [hasMultiple, index, onClose, onIndexChange, photos.length])

  if (!photo) return null

  const resolvedSrc = resolvePhotoSrc(photo.src)

  return (
    <div
      ref={rootRef}
      className="photo-lightbox"
      role="dialog"
      aria-modal="true"
      aria-label={`Photo ${index + 1} of ${photos.length}`}
      onClick={onClose}
    >
      <div className="photo-lightbox__shell" onClick={(event) => event.stopPropagation()}>
        <div className="photo-lightbox__bar">
          <span className="photo-lightbox__counter" aria-live="polite" aria-atomic="true">
            {String(index + 1).padStart(2, '0')} / {String(photos.length).padStart(2, '0')}
          </span>
          <button
            ref={closeButton}
            type="button"
            className="photo-lightbox__close"
            onClick={onClose}
            aria-label="Close full photo"
          >
            <Icon name="x" size={20} />
          </button>
        </div>

        <figure className="photo-lightbox__figure">
          <div className="photo-lightbox__frame">
            <PhotoImage
              key={`${resolvedSrc}-${index}`}
              src={resolvedSrc}
              alt={photo.caption || `Memory photograph ${index + 1}`}
              className="photo-lightbox__image"
              sizes="100vw"
              eager
            />
          </div>
          {photo.caption ? (
            <figcaption className="photo-lightbox__caption">{photo.caption}</figcaption>
          ) : null}
        </figure>

        {hasMultiple ? (
          <>
            <button
              type="button"
              className="photo-lightbox__nav photo-lightbox__nav--prev"
              onClick={() => onIndexChange((index - 1 + photos.length) % photos.length)}
              aria-label="Previous photo"
            >
              <Icon name="chevronLeft" size={24} />
            </button>
            <button
              type="button"
              className="photo-lightbox__nav photo-lightbox__nav--next"
              onClick={() => onIndexChange((index + 1) % photos.length)}
              aria-label="Next photo"
            >
              <Icon name="chevronRight" size={24} />
            </button>
          </>
        ) : null}
      </div>
    </div>
  )
}
