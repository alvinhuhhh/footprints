import { useEffect, useMemo, useState } from 'react'
import { AdminPage } from './components/AdminPage'
import { MemoryDrawer } from './components/MemoryDrawer'
import { MemoryMap } from './components/MemoryMap'
import { PasscodeGate } from './components/PasscodeGate'
import { Icon } from './components/icons'
import { fetchMemories } from './lib/api'
import { parseMemories } from '../shared/memory.ts'
import type { CategoryFilter, Memory, MemoryCategory } from './types'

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
        Your memories are safe and private. Check your connection and try again.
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

  useEffect(() => {
    let cancelled = false

    async function load() {
      try {
        const raw = await fetchMemories()
        const parsed = parseMemories(raw)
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
  const hasNext = selectedIndex < visibleMemories.length - 1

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
    if (!visibleMemories.length) return
    const nextIndex = selectedIndex < 0 ? 0 : selectedIndex + 1
    if (nextIndex < visibleMemories.length) setSelectedId(visibleMemories[nextIndex].id)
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
      />

      {selectedMemory ? (
        <MemoryDrawer
          key={selectedMemory.id}
          memory={selectedMemory}
          position={visibleMemories.length - selectedIndex}
          total={visibleMemories.length}
          onClose={clearSelection}
          onPrev={previousMemory}
          onNext={nextMemory}
          hasPrev={hasPrev}
          hasNext={hasNext}
        />
      ) : null}
    </div>
  )
}

function isAdminPath(): boolean {
  const path = window.location.pathname.replace(/\/+$/, '')
  return path === '/admin' || path.endsWith('/admin')
}

export default function App() {
  return <PasscodeGate>{isAdminPath() ? <AdminPage /> : <FootprintsApp />}</PasscodeGate>
}
