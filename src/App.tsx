import { useEffect, useMemo, useState } from 'react'
import { DevMemoryDraftModal } from './components/DevMemoryDraftModal'
import { MemoryDrawer } from './components/MemoryDrawer'
import { MemoryMap } from './components/MemoryMap'
import { PasscodeGate } from './components/PasscodeGate'
import { Icon } from './components/icons'
import { IS_DEV } from './lib/config'
import { isValidLatLng } from './lib/format'
import type {
  CategoryFilter,
  LatLngTuple,
  Memory,
  MemoryCategory,
  MemoryPhoto,
} from './types'

const VALID_CATEGORIES = new Set<MemoryCategory>(['date', 'trip', 'wishlist'])

function isLatLngTuple(value: unknown): value is LatLngTuple {
  return (
    Array.isArray(value) &&
    value.length === 2 &&
    typeof value[0] === 'number' &&
    typeof value[1] === 'number' &&
    isValidLatLng(value[0], value[1])
  )
}

function toPhoto(value: unknown): MemoryPhoto | null {
  if (!value || typeof value !== 'object') return null
  const candidate = value as Record<string, unknown>
  if (typeof candidate.src !== 'string' || !candidate.src.trim()) return null

  const photo: MemoryPhoto = { src: candidate.src }
  if (typeof candidate.caption === 'string') photo.caption = candidate.caption
  if (typeof candidate.takenAt === 'string') photo.takenAt = candidate.takenAt
  if (typeof candidate.camera === 'string') photo.camera = candidate.camera
  if (isLatLngTuple(candidate.gps)) photo.gps = candidate.gps
  return photo
}

function toMemory(value: unknown): Memory | null {
  if (!value || typeof value !== 'object') return null
  const candidate = value as Record<string, unknown>

  if (typeof candidate.id !== 'string' || !candidate.id.trim()) return null
  if (typeof candidate.title !== 'string' || !candidate.title.trim()) return null
  if (typeof candidate.date !== 'string' || !candidate.date.trim()) return null
  if (typeof candidate.category !== 'string') return null
  if (!VALID_CATEGORIES.has(candidate.category as MemoryCategory)) return null
  if (!isLatLngTuple(candidate.coords)) return null

  const memory: Memory = {
    id: candidate.id,
    title: candidate.title,
    date: candidate.date,
    category: candidate.category as MemoryCategory,
    coords: candidate.coords,
    story: typeof candidate.story === 'string' ? candidate.story : '',
  }

  if (Array.isArray(candidate.polyline)) {
    const points = candidate.polyline.filter(isLatLngTuple)
    if (points.length >= 2) memory.polyline = points
  }

  if (Array.isArray(candidate.photos)) {
    const photos = candidate.photos
      .map(toPhoto)
      .filter((photo): photo is MemoryPhoto => photo !== null)
    if (photos.length) memory.photos = photos
  }

  return memory
}

function sortMemories(memories: Memory[]): Memory[] {
  return [...memories].sort((a, b) => {
    const timeA = new Date(a.date).getTime()
    const timeB = new Date(b.date).getTime()
    if (Number.isNaN(timeA) || Number.isNaN(timeB)) return a.date.localeCompare(b.date)
    return timeA - timeB
  })
}

function yearRangeOf(memories: Memory[]): string {
  const years = memories
    .map((memory) => new Date(memory.date).getFullYear())
    .filter((year) => Number.isFinite(year))
  if (!years.length) return ''
  const min = Math.min(...years)
  const max = Math.max(...years)
  return min === max ? String(min) : `${min}–${max}`
}

function LoadingScreen() {
  return (
    <main className="app-gate app-gate--loading">
      <div className="brand-loader" aria-hidden="true">
        <Icon name="footprints" size={30} />
      </div>
      <p className="eyebrow">Unrolling the map</p>
      <h1>Footprints</h1>
      <p className="app-gate__copy">Gathering our little pins and stories…</p>
      <span className="loading-bar" aria-hidden="true">
        <span />
      </span>
    </main>
  )
}

function ErrorScreen({ message, onRetry }: { message: string; onRetry: () => void }) {
  return (
    <main className="app-gate">
      <div className="brand-loader brand-loader--error" aria-hidden="true">
        <Icon name="compass" size={28} />
      </div>
      <p className="eyebrow">The map did not open</p>
      <h1>Lost the trail</h1>
      <p className="app-gate__copy">{message}</p>
      <button className="primary-button" type="button" onClick={onRetry}>
        <Icon name="refresh" size={15} />
        Try again
      </button>
      <p className="app-gate__hint">
        Expected <code>public/data/memories.json</code> to be available at{' '}
        <code>/data/memories.json</code>.
      </p>
    </main>
  )
}

function FootprintsApp() {
  const [memories, setMemories] = useState<Memory[] | null>(null)
  const [error, setError] = useState('')
  const [filter, setFilter] = useState<CategoryFilter>('all')
  const [selectedId, setSelectedId] = useState<string | null>(null)
  const [reloadToken, setReloadToken] = useState(0)
  const [devOpen, setDevOpen] = useState(false)

  useEffect(() => {
    let cancelled = false

    async function load() {
      try {
        const response = await fetch('/data/memories.json', {
          headers: { Accept: 'application/json' },
          cache: 'no-cache',
        })

        if (!response.ok) {
          throw new Error(`Could not load memories.json (HTTP ${response.status}).`)
        }

        const raw: unknown = await response.json()
        if (!Array.isArray(raw)) {
          throw new Error('memories.json must contain an array of memory entries.')
        }

        const parsed = sortMemories(
          raw.map(toMemory).filter((memory): memory is Memory => memory !== null),
        )

        if (!cancelled) setMemories(parsed)
      } catch (loadError) {
        if (cancelled) return
        const message =
          loadError instanceof Error ? loadError.message : 'Unknown error loading memories.'
        setError(message)
      }
    }

    void load()
    return () => {
      cancelled = true
    }
  }, [reloadToken])

  const counts = useMemo(() => {
    const result: Record<MemoryCategory, number> = { date: 0, trip: 0, wishlist: 0 }
    for (const memory of memories ?? []) result[memory.category] += 1
    return result
  }, [memories])

  const visibleMemories = useMemo(() => {
    const source = memories ?? []
    return filter === 'all' ? source : source.filter((memory) => memory.category === filter)
  }, [memories, filter])

  const yearRange = useMemo(() => yearRangeOf(memories ?? []), [memories])

  const selectedIndex = selectedId
    ? visibleMemories.findIndex((memory) => memory.id === selectedId)
    : -1
  const selectedMemory = selectedIndex >= 0 ? visibleMemories[selectedIndex] : null
  const hasPrev = selectedIndex > 0
  const hasNext = selectedIndex >= 0 && selectedIndex < visibleMemories.length - 1

  function selectMemory(id: string) {
    setSelectedId((current) => (current === id ? null : id))
  }

  function clearSelection() {
    setSelectedId(null)
  }

  function selectFilter(next: CategoryFilter) {
    setFilter(next)
    setSelectedId(null)
  }

  function previousMemory() {
    if (selectedIndex > 0) setSelectedId(visibleMemories[selectedIndex - 1].id)
  }

  function nextMemory() {
    if (selectedIndex >= 0 && selectedIndex < visibleMemories.length - 1) {
      setSelectedId(visibleMemories[selectedIndex + 1].id)
    }
  }

  if (memories === null && !error) {
    return <LoadingScreen />
  }

  if (error) {
    return (
      <ErrorScreen
        message={error}
        onRetry={() => {
          setError('')
          setReloadToken((token) => token + 1)
        }}
      />
    )
  }

  return (
    <div className={`app-shell ${selectedMemory ? 'has-drawer' : ''}`}>
      <MemoryMap
        memories={visibleMemories}
        totalCount={memories?.length ?? 0}
        yearRange={yearRange}
        filter={filter}
        counts={counts}
        selectedMemory={selectedMemory}
        drawerOpen={Boolean(selectedMemory)}
        onFilterChange={selectFilter}
        onSelect={selectMemory}
        onClearSelection={clearSelection}
        onPrev={previousMemory}
        onNext={nextMemory}
        hasPrev={hasPrev}
        hasNext={hasNext}
        onOpenDev={() => setDevOpen(true)}
      />

      {selectedMemory ? (
        <MemoryDrawer
          memory={selectedMemory}
          position={selectedIndex + 1}
          total={visibleMemories.length}
          onClose={clearSelection}
          onPrev={previousMemory}
          onNext={nextMemory}
          hasPrev={hasPrev}
          hasNext={hasNext}
        />
      ) : null}

      {IS_DEV && devOpen ? (
        <DevMemoryDraftModal onClose={() => setDevOpen(false)} />
      ) : null}
    </div>
  )
}

export default function App() {
  return (
    <PasscodeGate>
      <FootprintsApp />
    </PasscodeGate>
  )
}
