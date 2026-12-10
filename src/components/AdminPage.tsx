import { useEffect, useState } from 'react'
import { deleteMemory, fetchMemories, lock } from '../lib/api'
import { resolvePhotoSrc } from '../lib/config'
import { categoryMeta } from '../lib/categories'
import { formatMemoryDate } from '../lib/format'
import { parseMemories } from '../../shared/memory.ts'
import type { Memory } from '../types'
import { Icon } from './icons'
import { MemoryComposer } from './MemoryComposer'
import { PhotoImage } from './PhotoImage'

export function AdminPage() {
  const [memories, setMemories] = useState<Memory[] | null>(null)
  const [error, setError] = useState('')
  const [composerOpen, setComposerOpen] = useState(false)
  const [editing, setEditing] = useState<Memory | null>(null)
  const [deleting, setDeleting] = useState('')

  async function load() {
    try {
      const raw = await fetchMemories()
      setMemories(parseMemories(raw))
    } catch (loadError) {
      setError(loadError instanceof Error ? loadError.message : 'Could not load memories.')
    }
  }

  useEffect(() => {
    let cancelled = false

    void (async () => {
      try {
        const raw = await fetchMemories()
        if (!cancelled) setMemories(parseMemories(raw))
      } catch (loadError) {
        if (cancelled) return
        setError(loadError instanceof Error ? loadError.message : 'Could not load memories.')
      }
    })()

    return () => {
      cancelled = true
    }
  }, [])

  async function remove(memory: Memory) {
    const confirmed = window.confirm(
      `Delete “${memory.title}”? It will disappear from the map.`,
    )
    if (!confirmed) return

    setDeleting(memory.id)
    setError('')
    try {
      await deleteMemory(memory.id)
      setMemories((current) => (current ?? []).filter((item) => item.id !== memory.id))
    } catch (deleteError) {
      setError(deleteError instanceof Error ? deleteError.message : 'Could not delete the memory.')
    } finally {
      setDeleting('')
    }
  }

  async function lockNow() {
    await lock()
    window.location.assign('/')
  }

  const sorted = [...(memories ?? [])].reverse()

  return (
    <main className="admin-shell">
      <header className="admin-header">
        <a className="admin-brand" href="/">
          <span className="brand__mark" aria-hidden="true">
            <Icon name="footprints" size={22} />
          </span>
          <span className="admin-brand__text">
            <strong>Footprints</strong>
            <small>Admin studio</small>
          </span>
        </a>

        <div className="admin-header__actions">
          <a className="soft-button" href="/">
            <Icon name="compass" size={14} />
            Back to map
          </a>
          <button className="soft-button" type="button" onClick={() => void lockNow()}>
            <Icon name="lock" size={14} />
            Lock
          </button>
        </div>
      </header>

      <section className="admin-hero">
        <div>
          <p className="eyebrow">A quieter corner</p>
          <h1>Add a memory</h1>
          <p>
            Add photos, pick the place, and write the story. Both of you see the new memory as soon
            as the map reloads.
          </p>
        </div>
        <button
          className="primary-button"
          type="button"
          onClick={() => {
            setEditing(null)
            setComposerOpen(true)
          }}
        >
          <Icon name="plus" size={16} />
          New memory
        </button>
      </section>

      <section className="admin-list" aria-labelledby="published-title">
        <div className="admin-list__head">
          <div>
            <h2 id="published-title">Published memories</h2>
            <p>{memories?.length ?? 0} pinned so far</p>
          </div>
          <button
            className="text-link"
            type="button"
            onClick={() => {
              setError('')
              void load()
            }}
          >
            <Icon name="refresh" size={13} />
            Refresh
          </button>
        </div>

        {error ? (
          <p className="form-message form-message--error" role="alert">
            <Icon name="alert" size={14} />
            {error}
          </p>
        ) : null}

        {memories === null ? (
          <p className="admin-empty">
            <span className="spinner" aria-hidden="true" />
            Gathering your memories…
          </p>
        ) : sorted.length ? (
          <div className="admin-memories">
            {sorted.map((memory) => {
              const meta = categoryMeta(memory.category)
              const photo = memory.photos?.[0]
              return (
                <article className="admin-memory" key={memory.id}>
                  {photo ? (
                    <div className="admin-memory__thumb">
                      <PhotoImage
                        src={resolvePhotoSrc(photo.src)}
                        alt={photo.caption || memory.title}
                        eager
                      />
                    </div>
                  ) : (
                    <div className="admin-memory__thumb admin-memory__thumb--empty" aria-hidden="true">
                      <Icon name={meta.icon} size={20} />
                    </div>
                  )}

                  <div className="admin-memory__body">
                    <span className="category-chip">
                      <Icon name={meta.icon} size={12} />
                      {meta.label}
                    </span>
                    <h3>{memory.title}</h3>
                    <p>{formatMemoryDate(memory.date)}</p>
                    <div className="admin-memory__meta">
                      <span>
                        <Icon name="image" size={12} />
                        {memory.photos?.length ?? 0}{' '}
                        {(memory.photos?.length ?? 0) === 1 ? 'photo' : 'photos'}
                      </span>
                      <span>{memory.story.slice(0, 90)}{memory.story.length > 90 ? '…' : ''}</span>
                    </div>
                  </div>

                  <div className="admin-memory__actions">
                    <button
                      className="icon-button icon-button--soft"
                      type="button"
                      onClick={() => {
                        setEditing(memory)
                        setComposerOpen(true)
                      }}
                      aria-label={`Edit ${memory.title}`}
                      title="Edit memory">
                      <Icon name="pencil" size={15} />
                    </button>
                    <button
                      className="icon-button icon-button--danger"
                      type="button"
                      onClick={() => void remove(memory)}
                      disabled={deleting === memory.id}
                      aria-label={`Delete ${memory.title}`}>
                      <Icon name="trash" size={15} />
                    </button>
                  </div>
                </article>
              )
            })}
          </div>
        ) : (
          <div className="admin-empty">
            <Icon name="compass" size={22} />
            <p>No memories yet. Add the first one.</p>
          </div>
        )}
      </section>

      {composerOpen ? (
        <MemoryComposer
          key={editing?.id ?? 'new'}
          memory={editing ?? undefined}
          onClose={() => {
            setComposerOpen(false)
            setEditing(null)
          }}
          onSaved={() => {
            setComposerOpen(false)
            setEditing(null)
            setError('')
            void load()
          }}
        />
      ) : null}
    </main>
  )
}
