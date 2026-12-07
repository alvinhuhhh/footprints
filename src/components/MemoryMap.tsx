import * as L from 'leaflet'
import { useCallback, useEffect, useRef } from 'react'
import { categoryMeta, FILTERS } from '../lib/categories'
import { IS_DEV, MAP_ATTRIBUTION, MAP_TILE_URL } from '../lib/config'
import {
  formatMemoryDate,
  formatMonth,
  formatShortDate,
} from '../lib/format'
import { markerGlyph } from '../lib/markerGlyph'
import { categoryStyle, pillStyle } from '../lib/style'
import type { CategoryFilter, Memory, MemoryCategory } from '../types'
import { Icon } from './icons'

interface MemoryMapProps {
  memories: Memory[]
  totalCount: number
  yearRange: string
  filter: CategoryFilter
  counts: Record<MemoryCategory, number>
  selectedMemory: Memory | null
  drawerOpen: boolean
  onFilterChange: (filter: CategoryFilter) => void
  onSelect: (id: string) => void
  onClearSelection: () => void
  onPrev: () => void
  onNext: () => void
  hasPrev: boolean
  hasNext: boolean
  onOpenDev?: () => void
}

function escapeHtml(value: string): string {
  return value.replace(/[&<>"']/g, (character) => {
    const entities: Record<string, string> = {
      '&': '&amp;',
      '<': '&lt;',
      '>': '&gt;',
      '"': '&quot;',
      "'": '&#39;',
    }
    return entities[character] ?? character
  })
}

function boundsFor(memories: Memory[]): L.LatLngBounds {
  const bounds = L.latLngBounds([])
  for (const memory of memories) {
    bounds.extend(memory.coords)
    memory.polyline?.forEach((point) => bounds.extend(point))
  }
  return bounds
}

function fitPadding(drawerOpen: boolean): L.FitBoundsOptions {
  const desktop = window.matchMedia('(min-width: 900px)').matches
  if (desktop) {
    return {
      paddingTopLeft: [90, 120],
      paddingBottomRight: [drawerOpen ? 470 : 120, 130],
      maxZoom: 12,
    }
  }
  return {
    paddingTopLeft: [36, 132],
    paddingBottomRight: [36, 190],
    maxZoom: 11,
  }
}

function fitMemories(
  map: L.Map,
  memories: Memory[],
  drawerOpen: boolean,
  animate: boolean,
): void {
  if (!memories.length) return
  const bounds = boundsFor(memories)
  if (!bounds.isValid()) return

  const options = fitPadding(drawerOpen)

  if (memories.length === 1) {
    map.flyTo(memories[0].coords, Math.max(map.getZoom(), 12), {
      duration: animate ? 1.1 : 0,
    })
    return
  }

  if (animate) {
    map.flyToBounds(bounds, { ...options, duration: 1.15, easeLinearity: 0.2 })
  } else {
    map.fitBounds(bounds, { ...options, animate: false })
  }
}

function focusOffset(drawerOpen: boolean): { x: number; y: number } {
  if (!drawerOpen) return { x: 0, y: 0 }
  const desktop = window.matchMedia('(min-width: 900px)').matches
  return desktop ? { x: 214, y: 0 } : { x: 0, y: 220 }
}

export function MemoryMap({
  memories,
  totalCount,
  yearRange,
  filter,
  counts,
  selectedMemory,
  drawerOpen,
  onFilterChange,
  onSelect,
  onClearSelection,
  onPrev,
  onNext,
  hasPrev,
  hasNext,
  onOpenDev,
}: MemoryMapProps) {
  const mapElement = useRef<HTMLDivElement>(null)
  const map = useRef<L.Map | null>(null)
  const routeLayer = useRef<L.LayerGroup | null>(null)
  const markerLayer = useRef<L.LayerGroup | null>(null)
  const timelineTrack = useRef<HTMLDivElement>(null)
  const previousFilter = useRef(filter)

  const callbacks = useRef({ onSelect, onClearSelection, onPrev, onNext })
  const liveData = useRef({ memories, drawerOpen })

  useEffect(() => {
    callbacks.current = { onSelect, onClearSelection, onPrev, onNext }
    liveData.current = { memories, drawerOpen }
  })

  // Create the Leaflet instance once.
  useEffect(() => {
    const element = mapElement.current
    if (!element || map.current) return undefined

    const instance = L.map(element, {
      zoomControl: false,
      attributionControl: false,
      minZoom: 1,
      maxZoom: 19,
      zoomSnap: 0.5,
      zoomDelta: 0.5,
      worldCopyJump: true,
      preferCanvas: true,
    })

    L.tileLayer(MAP_TILE_URL, {
      attribution: MAP_ATTRIBUTION,
      subdomains: 'abc',
      maxZoom: 20,
      crossOrigin: true,
    }).addTo(instance)

    L.control
      .attribution({ position: 'topright', prefix: false })
      .addTo(instance)

    routeLayer.current = L.layerGroup().addTo(instance)
    markerLayer.current = L.layerGroup().addTo(instance)
    map.current = instance
    instance.setView([26, 8], 2)

    const clickHandler = () => callbacks.current.onClearSelection()
    instance.on('click', clickHandler)

    const { memories: initialMemories, drawerOpen: initialDrawer } = liveData.current
    fitMemories(instance, initialMemories, initialDrawer, false)
    const sizeTimer = window.setTimeout(() => instance.invalidateSize(), 0)

    return () => {
      window.clearTimeout(sizeTimer)
      instance.off('click', clickHandler)
      instance.remove()
      map.current = null
      routeLayer.current = null
      markerLayer.current = null
    }
  }, [])

  const fitVisible = useCallback((animate: boolean) => {
    const instance = map.current
    if (!instance) return
    fitMemories(instance, memories, drawerOpen, animate)
  }, [memories, drawerOpen])

  // Routes + pins for the currently filtered set.
  useEffect(() => {
    const routes = routeLayer.current
    const pins = markerLayer.current
    if (!routes || !pins) return

    routes.clearLayers()
    pins.clearLayers()

    for (const memory of memories) {
      const meta = categoryMeta(memory.category)

      if (memory.polyline && memory.polyline.length > 1) {
        const points = memory.polyline.map(([lat, lng]) => L.latLng(lat, lng))

        L.polyline(points, {
          color: '#fffdf8',
          weight: 8,
          opacity: 0.85,
          lineCap: 'round',
          lineJoin: 'round',
          interactive: false,
        }).addTo(routes)

        const routeLine = L.polyline(points, {
          color: meta.color,
          weight: 3.5,
          opacity: 0.92,
          lineCap: 'round',
          lineJoin: 'round',
          dashArray: '1 8',
        }).addTo(routes)

        routeLine.on('click', () => callbacks.current.onSelect(memory.id))

        points.forEach((point, index) => {
          if (index === 0 || index === points.length - 1) return
          L.circleMarker(point, {
            radius: 3,
            color: '#fffdf8',
            weight: 2,
            fillColor: meta.color,
            fillOpacity: 1,
            interactive: false,
          }).addTo(routes)
        })
      }

      const selected = selectedMemory?.id === memory.id
      const icon = L.divIcon({
        className: `memory-marker memory-marker--${memory.category}${selected ? ' is-selected' : ''}`,
        html: `
          <span class="memory-marker__inner" style="--marker-color:${meta.color}">
            <span class="memory-marker__halo" aria-hidden="true"></span>
            <span class="memory-marker__pin" aria-hidden="true">
              <span class="memory-marker__glyph">${markerGlyph(meta.icon)}</span>
            </span>
          </span>
        `,
        iconSize: [42, 50],
        iconAnchor: [21, 46],
      })

      const marker = L.marker(memory.coords, {
        icon,
        riseOnHover: true,
        keyboard: true,
        title: memory.title,
        alt: `${meta.label}: ${memory.title}`,
      }).addTo(pins)

      marker.bindTooltip(
        `<span class="memory-tooltip__category">${escapeHtml(meta.label)}</span>
         <strong>${escapeHtml(memory.title)}</strong>
         <small>${escapeHtml(formatShortDate(memory.date))}</small>`,
        {
          direction: 'top',
          offset: [0, -38],
          opacity: 1,
          className: 'memory-tooltip',
        },
      )

      marker.on('click', () => callbacks.current.onSelect(memory.id))
      if (selected) marker.setZIndexOffset(1000)
    }
  }, [memories, selectedMemory])

  // Gentle camera move to the selected memory. Offset the target so the pin
  // stays centred in the visible part of the map (not behind the drawer).
  useEffect(() => {
    const instance = map.current
    if (!instance || !selectedMemory) return

    const desktop = window.matchMedia('(min-width: 900px)').matches
    const zoom = Math.max(instance.getZoom(), desktop ? 12.5 : 12)
    const point = instance.project(selectedMemory.coords, zoom)
    const offset = focusOffset(drawerOpen)
    const target = instance.unproject(point.add(L.point(offset.x, offset.y)), zoom)

    instance.flyTo(target, zoom, {
      duration: 1.15,
      easeLinearity: 0.22,
    })
  }, [selectedMemory, drawerOpen])

  // Re-frame when the category filter changes.
  useEffect(() => {
    if (previousFilter.current === filter) return
    previousFilter.current = filter
    fitVisible(true)
  }, [filter, fitVisible])

  // Keyboard: arrows walk the timeline, Escape closes the drawer.
  useEffect(() => {
    function handleKey(event: KeyboardEvent) {
      if (event.defaultPrevented || event.metaKey || event.ctrlKey || event.altKey) return
      const target = event.target as HTMLElement | null
      if (
        target &&
        (target.tagName === 'INPUT' ||
          target.tagName === 'TEXTAREA' ||
          target.tagName === 'SELECT' ||
          target.isContentEditable)
      ) {
        return
      }

      if (event.key === 'Escape') {
        callbacks.current.onClearSelection()
      } else if (event.key === 'ArrowLeft') {
        event.preventDefault()
        callbacks.current.onPrev()
      } else if (event.key === 'ArrowRight') {
        event.preventDefault()
        callbacks.current.onNext()
      }
    }

    window.addEventListener('keydown', handleKey)
    return () => window.removeEventListener('keydown', handleKey)
  }, [])

  const selectedIndex = selectedMemory
    ? memories.findIndex((memory) => memory.id === selectedMemory.id)
    : -1

  // Keep the active timeline chip in view.
  useEffect(() => {
    if (selectedIndex < 0) return
    const track = timelineTrack.current
    const active = track?.querySelector<HTMLElement>('.timeline__item.is-active')
    if (!track || !active) return

    track.scrollTo({
      left: active.offsetLeft - track.clientWidth / 2 + active.clientWidth / 2,
      behavior: 'smooth',
    })
  }, [selectedIndex])

  function filterCount(id: CategoryFilter): number {
    return id === 'all' ? totalCount : counts[id]
  }

  return (
    <div className="map-stage">
      <div className="map-canvas" ref={mapElement} aria-label="Interactive memory map" />

      <header className="map-header">
        <div className="brand">
          <span className="brand__mark" aria-hidden="true">
            <Icon name="footprints" size={23} />
          </span>
          <div className="brand__text">
            <h1>Footprints</h1>
            <p>
              {totalCount} {totalCount === 1 ? 'memory' : 'memories'}
              {yearRange ? <span aria-hidden="true"> · </span> : null}
              {yearRange}
            </p>
          </div>
        </div>

        <div className="map-header__actions">
          {IS_DEV && onOpenDev ? (
            <button
              className="dev-button"
              type="button"
              onClick={onOpenDev}
              aria-label="Author Memory JSON (Dev)"
            >
              <Icon name="sparkles" size={15} />
              <span className="dev-button__long" aria-hidden="true">
                Author Memory JSON
              </span>
              <span className="dev-button__short" aria-hidden="true">
                Author JSON
              </span>
              <span className="dev-button__tag" aria-hidden="true">
                Dev
              </span>
            </button>
          ) : null}
        </div>
      </header>

      <nav className="filters" aria-label="Filter memories by category">
        {FILTERS.map((item) => {
          const active = filter === item.id
          const count = filterCount(item.id)
          const meta = item.id === 'all' ? null : categoryMeta(item.id)
          return (
            <button
              key={item.id}
              type="button"
              className={`filter-pill ${active ? 'is-active' : ''}`}
              style={meta ? pillStyle(meta.color, meta.soft) : undefined}
              aria-pressed={active}
              onClick={() => onFilterChange(item.id)}
            >
              {meta ? (
                <span className="filter-pill__dot" style={{ background: meta.color }} />
              ) : null}
              <span>{item.label}</span>
              <span className="filter-pill__count">{count}</span>
            </button>
          )
        })}
      </nav>

      <div className="map-controls" role="group" aria-label="Map controls">
        <button
          className="map-control"
          type="button"
          onClick={() => map.current?.zoomIn(1)}
          aria-label="Zoom in"
        >
          <Icon name="plus" size={18} />
        </button>
        <button
          className="map-control"
          type="button"
          onClick={() => map.current?.zoomOut(1)}
          aria-label="Zoom out"
        >
          <Icon name="minus" size={18} />
        </button>
        <button
          className="map-control"
          type="button"
          onClick={() => fitVisible(true)}
          aria-label="Show all memories"
        >
          <Icon name="maximize" size={17} />
        </button>
      </div>

      {!memories.length ? (
        <div className="map-empty">
          <span className="map-empty__icon" aria-hidden="true">
            <Icon name="compass" size={22} />
          </span>
          <div>
            <strong>Nothing pinned here yet</strong>
            <p>Try another category, or add a memory in dev mode.</p>
          </div>
          {filter !== 'all' ? (
            <button type="button" className="text-link" onClick={() => onFilterChange('all')}>
              Show all
            </button>
          ) : null}
        </div>
      ) : null}

      <section
        className={`timeline ${drawerOpen ? 'timeline--behind-drawer' : ''}`}
        aria-label="Chronological memory timeline"
      >
        <div className="timeline__top">
          <span className="timeline__eyebrow">
            <Icon name="clock" size={13} />
            Our timeline
          </span>
          <div className="timeline__nav">
            <span className="timeline__progress">
              {selectedIndex >= 0
                ? `${selectedIndex + 1} / ${memories.length}`
                : `${memories.length} ${memories.length === 1 ? 'moment' : 'moments'}`}
            </span>
            <button
              type="button"
              onClick={onPrev}
              disabled={!hasPrev}
              aria-label="Previous memory"
            >
              <Icon name="chevronLeft" size={15} />
            </button>
            <button
              type="button"
              onClick={onNext}
              disabled={!hasNext}
              aria-label="Next memory"
            >
              <Icon name="chevronRight" size={15} />
            </button>
          </div>
        </div>

        <div className="timeline__track" ref={timelineTrack}>
          {memories.map((memory) => {
            const meta = categoryMeta(memory.category)
            const active = selectedMemory?.id === memory.id
            return (
              <button
                key={memory.id}
                type="button"
                className={`timeline__item ${active ? 'is-active' : ''}`}
                style={categoryStyle(meta.color, meta.soft)}
                onClick={() => onSelect(memory.id)}
                aria-current={active ? 'true' : undefined}
                title={`${memory.title} · ${formatMemoryDate(memory.date)}`}
              >
                <span className="timeline__dot" aria-hidden="true" />
                <span className="timeline__text">
                  <strong>{formatMonth(memory.date)}</strong>
                  <span>{memory.title}</span>
                </span>
              </button>
            )
          })}
        </div>
      </section>
    </div>
  )
}
