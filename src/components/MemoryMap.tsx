import * as L from 'leaflet'
import { useCallback, useEffect, useRef, useState } from 'react'
import { categoryMeta, FILTERS } from '../lib/categories'
import { MAP_ATTRIBUTION, MAP_TILE_URL } from '../lib/config'
import {
  formatMemoryDate,
  formatMonth,
  formatShortDate,
} from '../lib/format'
import { markerGlyph } from '../lib/markerGlyph'
import { categoryStyle, pillStyle } from '../lib/style'
import { useDraggable } from '../lib/useDraggable'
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
  }
  return bounds
}

const TIMELINE_BREAKPOINT = 1200

function timelineIsVisible(drawerOpen: boolean): boolean {
  return !drawerOpen || window.innerWidth >= TIMELINE_BREAKPOINT
}

function fitPadding(drawerOpen: boolean): L.FitBoundsOptions {
  const desktop = window.matchMedia('(min-width: 900px)').matches
  if (desktop) {
    // Leave room for the vertical timeline on the left and the drawer on the right.
    return {
      paddingTopLeft: [timelineIsVisible(drawerOpen) ? 400 : 90, 126],
      paddingBottomRight: [drawerOpen ? 470 : 90, 90],
      maxZoom: 12,
    }
  }

  // The timeline becomes a bottom card on phones.
  const timelineHeight = Math.min(window.innerHeight * 0.44, 390) + 28
  return {
    paddingTopLeft: [34, 132],
    paddingBottomRight: [34, timelineHeight],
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
  if (!desktop) return { x: 0, y: 220 }
  // When the timeline is visible it and the drawer roughly balance each other
  // out, so the selected pin can sit near the centre of the remaining map.
  return { x: timelineIsVisible(drawerOpen) ? 22 : 214, y: 0 }
}

interface TimelineGroup {
  year: string
  memories: Memory[]
}

function groupByYear(memories: Memory[]): TimelineGroup[] {
  const groups: TimelineGroup[] = []
  for (const memory of memories) {
    const year = memory.date.slice(0, 4) || 'Unknown'
    const last = groups[groups.length - 1]
    if (last && last.year === year) last.memories.push(memory)
    else groups.push({ year, memories: [memory] })
  }
  return groups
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
}: MemoryMapProps) {
  const mapElement = useRef<HTMLDivElement>(null)
  const map = useRef<L.Map | null>(null)
  const markerLayer = useRef<L.LayerGroup | null>(null)
  const timelineTrack = useRef<HTMLDivElement>(null)
  const previousFilter = useRef(filter)
  const {
    ref: timelineRef,
    dragging: timelineDragging,
    dragStyle: timelineDragStyle,
    dragHandlers: timelineDragHandlers,
  } = useDraggable<HTMLElement>()
  const [narrowViewport, setNarrowViewport] = useState(
    () => window.matchMedia(`(max-width: ${TIMELINE_BREAKPOINT - 1}px)`).matches,
  )

  useEffect(() => {
    const query = window.matchMedia(`(max-width: ${TIMELINE_BREAKPOINT - 1}px)`)
    const update = () => setNarrowViewport(query.matches)
    update()
    query.addEventListener('change', update)
    return () => query.removeEventListener('change', update)
  }, [])

  const timelineHidden = drawerOpen && narrowViewport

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
      markerLayer.current = null
    }
  }, [])

  const fitVisible = useCallback((animate: boolean) => {
    const instance = map.current
    if (!instance) return
    fitMemories(instance, memories, drawerOpen, animate)
  }, [memories, drawerOpen])

  // Pins for the currently filtered set.
  useEffect(() => {
    const pins = markerLayer.current
    if (!pins) return

    pins.clearLayers()

    for (const memory of memories) {
      const meta = categoryMeta(memory.category)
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
  const timelineGroups = groupByYear(memories)

  // Keep the active timeline card in view as the selection moves.
  useEffect(() => {
    if (selectedIndex < 0) return
    const track = timelineTrack.current
    const active = track?.querySelector<HTMLElement>('.timeline__item.is-active')
    if (!track || !active) return

    const trackRect = track.getBoundingClientRect()
    const activeRect = active.getBoundingClientRect()
    const targetTop =
      track.scrollTop +
      activeRect.top -
      trackRect.top -
      track.clientHeight / 2 +
      activeRect.height / 2

    track.scrollTo({ top: Math.max(0, targetTop), behavior: 'smooth' })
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
          <a
            className="dev-button"
            href="/admin"
            aria-label="Open the admin studio"
          >
            <Icon name="sparkles" size={15} />
            <span className="dev-button__long" aria-hidden="true">
              Admin studio
            </span>
            <span className="dev-button__short" aria-hidden="true">
              Studio
            </span>
          </a>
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
            <p>Try another category, or add a new memory.</p>
          </div>
          {filter !== 'all' ? (
            <button type="button" className="text-link" onClick={() => onFilterChange('all')}>
              Show all
            </button>
          ) : null}
        </div>
      ) : null}

      <section
        ref={timelineRef}
        className={`timeline ${drawerOpen ? 'timeline--behind-drawer' : ''} ${
          timelineDragging ? 'is-dragging' : ''
        }`}
        style={timelineDragStyle}
        aria-label="Chronological memory timeline"
        aria-hidden={timelineHidden || undefined}
        inert={timelineHidden}
      >
        <div className="timeline__top" {...timelineDragHandlers}>
          <div className="timeline__heading">
            <span className="timeline__eyebrow">
              <Icon name="clock" size={13} />
              Our timeline
            </span>
            <span className="timeline__sub">
              {memories.length
                ? `${memories.length} ${memories.length === 1 ? 'moment' : 'moments'}${
                    yearRange ? ` · ${yearRange}` : ''
                  }`
                : 'No moments in this view'}
            </span>
          </div>
          {selectedIndex >= 0 ? (
            <span className="timeline__progress">
              {String(selectedIndex + 1).padStart(2, '0')} /{' '}
              {String(memories.length).padStart(2, '0')}
            </span>
          ) : null}
        </div>

        <div className="timeline__track" ref={timelineTrack}>
          {timelineGroups.length ? (
            timelineGroups.map((group) => (
              <div className="timeline__group" key={group.year}>
                <span className="timeline__year">{group.year}</span>
                {group.memories.map((memory) => {
                  const meta = categoryMeta(memory.category)
                  const active = selectedMemory?.id === memory.id
                  const photoCount = memory.photos?.length ?? 0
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
                      <span className="timeline__mark" aria-hidden="true">
                        <Icon name={meta.icon} size={15} />
                      </span>
                      <span className="timeline__text">
                        <span className="timeline__kicker">
                          {formatMonth(memory.date)} · {meta.label}
                        </span>
                        <strong>{memory.title}</strong>
                        {photoCount ? (
                          <span className="timeline__meta">
                            <Icon name="image" size={11} />
                            {photoCount} {photoCount === 1 ? 'photo' : 'photos'}
                          </span>
                        ) : null}
                      </span>
                      <Icon className="timeline__chevron" name="chevronRight" size={13} />
                    </button>
                  )
                })}
              </div>
            ))
          ) : (
            <p className="timeline__empty">
              <Icon name="compass" size={18} />
              Try another category to see its moments.
            </p>
          )}
        </div>
      </section>
    </div>
  )
}
