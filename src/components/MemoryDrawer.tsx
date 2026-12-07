import { categoryMeta } from '../lib/categories'
import { formatCoord, formatDistance, formatMemoryDate, polylineDistanceKm } from '../lib/format'
import type { Memory } from '../types'
import { MemoryPhotoCard } from './MemoryPhotoCard'
import { categoryStyle } from '../lib/style'
import { Icon } from './icons'

interface MemoryDrawerProps {
  memory: Memory
  position: number
  total: number
  onClose: () => void
  onPrev: () => void
  onNext: () => void
  hasPrev: boolean
  hasNext: boolean
}

export function MemoryDrawer({
  memory,
  position,
  total,
  onClose,
  onPrev,
  onNext,
  hasPrev,
  hasNext,
}: MemoryDrawerProps) {
  const meta = categoryMeta(memory.category)
  const photos = memory.photos ?? []
  const route = memory.polyline
  const hasRoute = Array.isArray(route) && route.length > 1
  const distance = hasRoute ? polylineDistanceKm(route) : 0
  const mapsUrl = `https://www.google.com/maps/search/?api=1&query=${memory.coords[0]},${memory.coords[1]}`

  return (
    <aside
      className="drawer"
      role="dialog"
      aria-labelledby="memory-drawer-title"
      style={categoryStyle(meta.color, meta.soft)}
    >
      <div className="drawer__handle" aria-hidden="true" />

      <header className="drawer__header">
        <div className="drawer__topline">
          <span className="category-chip">
            <Icon name={meta.icon} size={13} />
            {meta.label}
          </span>

          <div className="drawer__top-actions">
            <span className="drawer__count" aria-label={`Memory ${position} of ${total}`}>
              {String(position).padStart(2, '0')} / {String(total).padStart(2, '0')}
            </span>
            <button className="icon-button icon-button--soft" type="button" onClick={onClose} aria-label="Close memory">
              <Icon name="x" size={18} />
            </button>
          </div>
        </div>

        <h2 className="drawer__title" id="memory-drawer-title">
          {memory.title}
        </h2>

        <div className="drawer__dateline">
          <span>
            <Icon name="calendar" size={14} />
            {formatMemoryDate(memory.date)}
          </span>
          {hasRoute ? (
            <span>
              <Icon name="route" size={14} />
              {formatDistance(distance)}
            </span>
          ) : null}
          {photos.length ? (
            <span>
              <Icon name="image" size={14} />
              {photos.length} {photos.length === 1 ? 'photo' : 'photos'}
            </span>
          ) : null}
        </div>
      </header>

      <div className="drawer__scroll">
        <div className="drawer__location">
          <span className="drawer__coord">
            <Icon name="mapPin" size={14} />
            {formatCoord(memory.coords)}
          </span>
          <a className="text-link" href={mapsUrl} target="_blank" rel="noreferrer">
            Open in Maps
            <Icon name="externalLink" size={12} />
          </a>
        </div>

        {memory.story ? <p className="drawer__story">{memory.story}</p> : null}

        {hasRoute ? (
          <div className="route-banner">
            <span className="route-banner__icon" aria-hidden="true">
              <Icon name="route" size={19} />
            </span>
            <div>
              <strong>
                {route.length} stops · {formatDistance(distance)}
              </strong>
              <small>The route we traced, drawn on the map.</small>
            </div>
          </div>
        ) : null}

        <section className="drawer__photos" aria-labelledby="drawer-photos-title">
          <div className="section-heading">
            <h3 id="drawer-photos-title">Photographs</h3>
            {photos.length ? <span>{photos.length}</span> : null}
          </div>

          {photos.length ? (
            <div className="photo-stack">
              {photos.map((photo, index) => (
                <MemoryPhotoCard key={`${photo.src}-${index}`} photo={photo} index={index} />
              ))}
            </div>
          ) : (
            <div className="drawer__empty-photos">
              <span className="drawer__empty-icon" aria-hidden="true">
                <Icon name="image" size={22} />
              </span>
              <p>No photographs tucked into this memory yet.</p>
            </div>
          )}
        </section>

        <nav className="drawer__nav" aria-label="Chronological memory navigation">
          <button type="button" onClick={onPrev} disabled={!hasPrev} className="drawer__nav-button">
            <Icon name="chevronLeft" size={18} />
            <span>
              <small>Earlier</small>
              <strong>{hasPrev ? 'Previous memory' : 'Start of the story'}</strong>
            </span>
          </button>

          <button
            type="button"
            onClick={onNext}
            disabled={!hasNext}
            className="drawer__nav-button drawer__nav-button--next"
          >
            <span>
              <small>Later</small>
              <strong>{hasNext ? 'Next memory' : 'Latest memory'}</strong>
            </span>
            <Icon name="chevronRight" size={18} />
          </button>
        </nav>
      </div>
    </aside>
  )
}
