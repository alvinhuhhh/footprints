import { useEffect, useState } from 'react'
import { resolvePhotoSrc } from '../lib/config'
import { mergePhotoMetadata, readPhotoMetadata } from '../lib/exif'
import { formatTimestamp } from '../lib/format'
import type { MemoryPhoto, PhotoMetadata } from '../types'
import { PhotoImage } from './PhotoImage'
import { PlaceName } from './PlaceName'
import { Icon } from './icons'

interface MemoryPhotoCardProps {
  photo: MemoryPhoto
  index: number
  onView: () => void
}

export function MemoryPhotoCard({ photo, index, onView }: MemoryPhotoCardProps) {
  const [exif, setExif] = useState<PhotoMetadata>({})
  const [inspected, setInspected] = useState(false)
  const resolvedSrc = resolvePhotoSrc(photo.src)

  useEffect(() => {
    let active = true

    void readPhotoMetadata(resolvedSrc).then((metadata) => {
      if (!active) return
      setExif(metadata)
      setInspected(true)
    })

    return () => {
      active = false
    }
  }, [resolvedSrc])

  const metadata = mergePhotoMetadata(exif, {
    takenAt: photo.takenAt,
    gps: photo.gps,
    camera: photo.camera,
  })

  const takenAt = formatTimestamp(metadata.takenAt)
  const hasExif = Boolean(metadata.takenAt || metadata.gps || metadata.camera)

  return (
    <figure className="photo-card">
      <button
        type="button"
        className="photo-card__frame photo-card__trigger"
        onClick={onView}
        aria-label={`View photo ${index + 1} full size${photo.caption ? `: ${photo.caption}` : ''}`}
      >
        <PhotoImage
          src={resolvedSrc}
          alt={photo.caption || `Memory photograph ${index + 1}`}
          className="photo-card__image"
          sizes="(max-width: 640px) 92vw, 420px"
          eager={index === 0}
        />
        <span className="photo-card__number" aria-hidden="true">
          {String(index + 1).padStart(2, '0')}
        </span>
        <span className="photo-card__expand" aria-hidden="true">
          <Icon name="maximize" size={13} />
        </span>
      </button>

      <figcaption className="photo-card__body">
        {photo.caption ? <p className="photo-card__caption">{photo.caption}</p> : null}

        <dl className="photo-meta" aria-label="Photo details">
          {takenAt ? (
            <div className="photo-meta__row">
              <dt>
                <Icon name="clock" size={14} />
                <span className="sr-only">Captured</span>
              </dt>
              <dd>{takenAt}</dd>
            </div>
          ) : null}

          {metadata.camera ? (
            <div className="photo-meta__row">
              <dt>
                <Icon name="camera" size={14} />
                <span className="sr-only">Camera</span>
              </dt>
              <dd>{metadata.camera}</dd>
            </div>
          ) : null}

          {metadata.gps ? (
            <div className="photo-meta__row">
              <dt>
                <Icon name="mapPin" size={14} />
                <span className="sr-only">Photo location</span>
              </dt>
              <dd>
                <a
                  href={`https://www.google.com/maps/search/?api=1&query=${metadata.gps[0]},${metadata.gps[1]}`}
                  target="_blank"
                  rel="noreferrer"
                  title="Open photo location in Google Maps"
                >
                  <PlaceName coords={metadata.gps} precision={4} />
                  <Icon name="externalLink" size={11} />
                </a>
              </dd>
            </div>
          ) : null}
        </dl>

        {!hasExif && inspected ? (
          <p className="photo-meta__empty">No extra details in this photo.</p>
        ) : null}
      </figcaption>
    </figure>
  )
}
