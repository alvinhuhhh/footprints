import * as L from 'leaflet'
import { useEffect, useRef, useState } from 'react'
import { copyText, downloadText } from '../lib/clipboard'
import { CATEGORY_META, CATEGORY_ORDER } from '../lib/categories'
import { MAP_ATTRIBUTION, MAP_TILE_URL, R2_PUBLIC_URL } from '../lib/config'
import { readPhotoMetadata } from '../lib/exif'
import {
  fileBaseName,
  fileExtension,
  formatBytes,
  formatCoord,
  formatTimestamp,
  isValidLatLng,
  slugify,
  toDateInputValue,
} from '../lib/format'
import { isHeicFile } from '../lib/heic'
import type { Memory, MemoryCategory, PhotoMetadata } from '../types'
import { PhotoImage } from './PhotoImage'
import { Icon } from './icons'

const ACCEPTED_FILES = /\.(?:heic|heif|jpe?g|webp)$/i
const ACCEPT_ATTRIBUTE = '.heic,.heif,.jpg,.jpeg,.webp,image/heic,image/heif,image/jpeg,image/webp'
const MAX_FILES = 12

interface DraftFile {
  id: string
  file: File
  previewUrl: string
  heic: boolean
  parsing: boolean
  meta: PhotoMetadata
  caption: string
}

interface DevMemoryDraftModalProps {
  onClose: () => void
}

let draftSequence = 0
function nextDraftId(): string {
  draftSequence += 1
  return `draft-${Date.now()}-${draftSequence}`
}

function fallbackDate(): string {
  const now = new Date()
  const month = String(now.getMonth() + 1).padStart(2, '0')
  const day = String(now.getDate()).padStart(2, '0')
  return `${now.getFullYear()}-${month}-${day}`
}

function buildObjectKey(file: File, date: string, title: string): string {
  const isoDate = /^\d{4}-\d{2}-\d{2}$/.test(date) ? date : fallbackDate()
  const [year, month, day] = isoDate.split('-')
  const extension = fileExtension(file.name) || 'jpg'
  const folder = slugify(title || 'memory')
  const base = slugify(fileBaseName(file.name))
  return `photos/${year}/${month}/${day}/${folder}/${base}.${extension}`
}

function pickerIcon(): L.DivIcon {
  return L.divIcon({
    className: 'draft-picker__marker',
    html: '<span></span>',
    iconSize: [24, 24],
    iconAnchor: [12, 12],
  })
}

function LocationPicker({
  position,
  onPick,
}: {
  position: [number, number] | null
  onPick: (lat: number, lng: number) => void
}) {
  const element = useRef<HTMLDivElement>(null)
  const map = useRef<L.Map | null>(null)
  const marker = useRef<L.Marker | null>(null)
  const initialPosition = useRef(position)
  const onPickRef = useRef(onPick)

  useEffect(() => {
    onPickRef.current = onPick
  }, [onPick])

  useEffect(() => {
    const container = element.current
    if (!container || map.current) return undefined

    const instance = L.map(container, {
      zoomControl: false,
      attributionControl: false,
      minZoom: 2,
      maxZoom: 18,
      dragging: !window.matchMedia('(pointer: coarse)').matches,
    })

    L.tileLayer(MAP_TILE_URL, {
      attribution: MAP_ATTRIBUTION,
      subdomains: 'abc',
      maxZoom: 20,
    }).addTo(instance)

    L.control.attribution({ position: 'bottomright', prefix: false }).addTo(instance)

    const start = initialPosition.current
    instance.setView(start ?? [28, 8], start ? 9 : 2)

    if (start) {
      marker.current = L.marker(start, { icon: pickerIcon() }).addTo(instance)
    }

    instance.on('click', (event: L.LeafletMouseEvent) => {
      const { lat, lng } = event.latlng
      if (marker.current) {
        marker.current.setLatLng([lat, lng])
      } else {
        marker.current = L.marker([lat, lng], { icon: pickerIcon() }).addTo(instance)
      }
      onPickRef.current(lat, lng)
    })

    map.current = instance
    const first = window.setTimeout(() => instance.invalidateSize(), 60)
    const second = window.setTimeout(() => instance.invalidateSize(), 320)

    return () => {
      window.clearTimeout(first)
      window.clearTimeout(second)
      instance.remove()
      map.current = null
      marker.current = null
    }
  }, [])

  const positionLat = position?.[0]
  const positionLng = position?.[1]

  useEffect(() => {
    const instance = map.current
    if (!instance || positionLat === undefined || positionLng === undefined) return

    const next: [number, number] = [positionLat, positionLng]
    if (marker.current) {
      marker.current.setLatLng(next)
    } else {
      marker.current = L.marker(next, { icon: pickerIcon() }).addTo(instance)
    }
    instance.flyTo(next, Math.max(instance.getZoom(), 10), { duration: 0.7 })
  }, [positionLat, positionLng])

  return <div className="draft-picker" ref={element} aria-label="Click the map to pick coordinates" />
}

export function DevMemoryDraftModal({ onClose }: DevMemoryDraftModalProps) {
  const [title, setTitle] = useState('')
  const [date, setDate] = useState('')
  const [category, setCategory] = useState<MemoryCategory>('date')
  const [story, setStory] = useState('')
  const [latitude, setLatitude] = useState('')
  const [longitude, setLongitude] = useState('')
  const [files, setFiles] = useState<DraftFile[]>([])
  const [dragOver, setDragOver] = useState(false)
  const [fileError, setFileError] = useState('')
  const [toast, setToast] = useState('')
  const [includeRoute, setIncludeRoute] = useState(true)

  const fileInput = useRef<HTMLInputElement>(null)
  const objectUrls = useRef<Set<string>>(new Set())
  const toastTimer = useRef<number | undefined>(undefined)
  const onCloseRef = useRef(onClose)

  useEffect(() => {
    onCloseRef.current = onClose
  }, [onClose])

  useEffect(() => {
    const previousOverflow = document.body.style.overflow
    const urls = objectUrls.current
    document.body.style.overflow = 'hidden'

    function onKeyDown(event: KeyboardEvent) {
      if (event.key === 'Escape') onCloseRef.current()
    }

    window.addEventListener('keydown', onKeyDown)
    return () => {
      document.body.style.overflow = previousOverflow
      window.removeEventListener('keydown', onKeyDown)
      urls.forEach((url) => URL.revokeObjectURL(url))
      urls.clear()
    }
  }, [])

  function showToast(message: string) {
    setToast(message)
    window.clearTimeout(toastTimer.current)
    toastTimer.current = window.setTimeout(() => setToast(''), 2400)
  }

  function addFiles(list: FileList | File[]) {
    const incoming = Array.from(list)
    if (!incoming.length) return

    const accepted = incoming.filter((file) => ACCEPTED_FILES.test(file.name))
    const unsupported = incoming.length - accepted.length
    const room = Math.max(0, MAX_FILES - files.length)
    const chosen = accepted.slice(0, room)

    if (unsupported > 0) {
      setFileError(
        `${unsupported} file${unsupported === 1 ? '' : 's'} skipped. Use HEIC, HEIF, JPG, JPEG, or WebP.`,
      )
    } else if (accepted.length > room) {
      setFileError(`You can attach up to ${MAX_FILES} photos to one memory draft.`)
    } else {
      setFileError('')
    }

    if (!chosen.length) return

    const drafts: DraftFile[] = chosen.map((file) => {
      const previewUrl = URL.createObjectURL(file)
      objectUrls.current.add(previewUrl)
      return {
        id: nextDraftId(),
        file,
        previewUrl,
        heic: isHeicFile(file),
        parsing: true,
        meta: {},
        caption: '',
      }
    })

    setFiles((current) => [...current, ...drafts])

    for (const draft of drafts) {
      void readPhotoMetadata(draft.file).then((metadata) => {
        setFiles((current) =>
          current.map((item) =>
            item.id === draft.id ? { ...item, meta: metadata, parsing: false } : item,
          ),
        )

        if (metadata.gps) {
          setLatitude((current) => current.trim() || metadata.gps![0].toFixed(6))
          setLongitude((current) => current.trim() || metadata.gps![1].toFixed(6))
        }

        if (metadata.takenAt) {
          setDate((current) => current || toDateInputValue(metadata.takenAt))
        }
      })
    }
  }

  function removeFile(id: string) {
    setFiles((current) => {
      const target = current.find((item) => item.id === id)
      if (target) {
        URL.revokeObjectURL(target.previewUrl)
        objectUrls.current.delete(target.previewUrl)
      }
      return current.filter((item) => item.id !== id)
    })
  }

  function updateCaption(id: string, caption: string) {
    setFiles((current) =>
      current.map((item) => (item.id === id ? { ...item, caption } : item)),
    )
  }

  function pickPhotoGps(gps: [number, number]) {
    setLatitude(gps[0].toFixed(6))
    setLongitude(gps[1].toFixed(6))
  }

  function resetDraft() {
    objectUrls.current.forEach((url) => URL.revokeObjectURL(url))
    objectUrls.current.clear()
    setFiles([])
    setTitle('')
    setDate('')
    setCategory('date')
    setStory('')
    setLatitude('')
    setLongitude('')
    setFileError('')
    setIncludeRoute(true)
    showToast('Draft cleared')
  }

  const latNumber = latitude.trim() === '' ? null : Number(latitude)
  const lngNumber = longitude.trim() === '' ? null : Number(longitude)
  const coordsValid =
    latNumber !== null &&
    lngNumber !== null &&
    !Number.isNaN(latNumber) &&
    !Number.isNaN(lngNumber) &&
    isValidLatLng(latNumber, lngNumber)
  const coords: [number, number] =
    latNumber !== null && lngNumber !== null && coordsValid ? [latNumber, lngNumber] : [0, 0]
  const pickerPosition: [number, number] | null = coordsValid ? coords : null

  const keyFor = (draft: DraftFile) => buildObjectKey(draft.file, date, title)
  const gpsPhotos = files.filter((draft) => draft.meta.gps)

  const entry: Memory = {
    id: `${slugify(title || 'memory')}-${date || 'undated'}`,
    title: title.trim() || 'Untitled memory',
    date,
    category,
    coords: coordsValid ? coords : [0, 0],
    story: story.trim(),
  }

  if (category === 'trip' && includeRoute && gpsPhotos.length > 1) {
    entry.polyline = gpsPhotos.map((draft) => draft.meta.gps!)
  }

  if (files.length) {
    entry.photos = files.map((draft) => ({
      src: keyFor(draft),
      ...(draft.caption.trim() ? { caption: draft.caption.trim() } : {}),
      ...(draft.meta.takenAt ? { takenAt: draft.meta.takenAt } : {}),
      ...(draft.meta.gps ? { gps: draft.meta.gps } : {}),
      ...(draft.meta.camera ? { camera: draft.meta.camera } : {}),
    }))
  }

  const entryJson = JSON.stringify(entry, null, 2)
  const issues: string[] = []
  if (!title.trim()) issues.push('Add a title.')
  if (!date) issues.push('Pick the memory date.')
  if (!coordsValid) issues.push('Set latitude + longitude, tap the map, or use photo GPS.')
  const ready = issues.length === 0

  const firstKey = files[0] ? keyFor(files[0]) : ''
  const wranglerExample = files[0]
    ? `npx wrangler r2 object put <BUCKET>/${firstKey} --file="./${files[0].file.name}"`
    : 'npx wrangler r2 object put <BUCKET>/photos/2026/05/12/our-trip/photo.jpg --file="./photo.jpg"'

  async function copyJson() {
    if (!ready) return
    const ok = await copyText(entryJson)
    showToast(ok ? 'JSON copied — paste it into public/data/memories.json' : 'Could not copy automatically')
  }

  function downloadJson() {
    if (!ready) return
    downloadText(`memory-${slugify(title || 'draft')}.json`, `${entryJson}\n`)
    showToast('JSON entry downloaded')
  }

  async function copyKey(key: string) {
    const ok = await copyText(key)
    showToast(ok ? 'R2 key copied' : 'Could not copy key')
  }

  async function copyAllKeys() {
    if (!files.length) return
    const ok = await copyText(files.map(keyFor).join('\n'))
    showToast(ok ? 'All R2 keys copied' : 'Could not copy keys')
  }

  const hasPhotos = files.length > 0

  return (
    <div
      className="dev-modal-backdrop"
      onMouseDown={(event) => {
        if (event.target === event.currentTarget) onClose()
      }}
    >
      <div
        className="dev-modal"
        role="dialog"
        aria-modal="true"
        aria-labelledby="dev-modal-title"
      >
        <header className="dev-modal__header">
          <div className="dev-modal__heading">
            <span className="dev-badge">
              <span className="dev-badge__dot" aria-hidden="true" />
              Dev only
            </span>
            <h2 id="dev-modal-title">Author Memory JSON</h2>
            <p>
              Drop photos, pull EXIF locally, pick the spot, and copy a ready-to-paste
              <code> memories.json </code> entry. Nothing leaves this browser.
            </p>
          </div>
          <button className="icon-button" type="button" onClick={onClose} aria-label="Close dev author">
            <Icon name="x" size={20} />
          </button>
        </header>

        <div className="dev-modal__body">
          <div className="dev-modal__main">
            <section className="draft-section" aria-labelledby="draft-photos-title">
              <div className="draft-section__head">
                <span className="draft-step">01</span>
                <div>
                  <h3 id="draft-photos-title">Drop the photographs</h3>
                  <p>HEIC, HEIF, JPG, JPEG, or WebP. Up to {MAX_FILES} per memory.</p>
                </div>
              </div>

              <div
                className={`dropzone ${dragOver ? 'is-dragging' : ''}`}
                role="button"
                tabIndex={0}
                onClick={() => fileInput.current?.click()}
                onKeyDown={(event) => {
                  if (event.key === 'Enter' || event.key === ' ') {
                    event.preventDefault()
                    fileInput.current?.click()
                  }
                }}
                onDragEnter={(event) => {
                  event.preventDefault()
                  setDragOver(true)
                }}
                onDragOver={(event) => {
                  event.preventDefault()
                  setDragOver(true)
                }}
                onDragLeave={(event) => {
                  event.preventDefault()
                  setDragOver(false)
                }}
                onDrop={(event) => {
                  event.preventDefault()
                  setDragOver(false)
                  addFiles(event.dataTransfer.files)
                }}
              >
                <span className="dropzone__icon" aria-hidden="true">
                  <Icon name="upload" size={24} />
                </span>
                <strong>Drop iPhone photos here</strong>
                <span>or click to choose files</span>
                <small>EXIF date, GPS, and camera model are read on-device with exifr.</small>
              </div>

              <input
                ref={fileInput}
                className="sr-only"
                type="file"
                accept={ACCEPT_ATTRIBUTE}
                multiple
                aria-label="Choose photos for the memory draft"
                onChange={(event) => {
                  if (event.target.files) addFiles(event.target.files)
                  event.target.value = ''
                }}
              />

              {fileError ? (
                <p className="form-message form-message--error" role="alert">
                  <Icon name="alert" size={14} />
                  {fileError}
                </p>
              ) : null}

              {hasPhotos ? (
                <div className="draft-photo-list">
                  {files.map((draft) => {
                    const key = keyFor(draft)
                    return (
                      <article className="draft-photo" key={draft.id}>
                        <div className="draft-photo__thumb">
                          <PhotoImage
                            src={draft.previewUrl}
                            alt={draft.file.name}
                            forceHeic={draft.heic}
                            eager
                          />
                          <span className="draft-photo__type">
                            {draft.heic ? 'HEIC' : fileExtension(draft.file.name).toUpperCase() || 'IMG'}
                          </span>
                        </div>

                        <div className="draft-photo__body">
                          <div className="draft-photo__name">
                            <strong title={draft.file.name}>{draft.file.name}</strong>
                            <span>
                              {formatBytes(draft.file.size)}
                              {draft.heic ? ' · converted for preview' : ''}
                            </span>
                          </div>

                          {draft.parsing ? (
                            <p className="draft-photo__parsing">
                              <span className="spinner" aria-hidden="true" />
                              Reading EXIF…
                            </p>
                          ) : (
                            <div className="draft-photo__meta">
                              {draft.meta.takenAt ? (
                                <span>
                                  <Icon name="clock" size={12} />
                                  {formatTimestamp(draft.meta.takenAt)}
                                </span>
                              ) : null}
                              {draft.meta.camera ? (
                                <span>
                                  <Icon name="camera" size={12} />
                                  {draft.meta.camera}
                                </span>
                              ) : null}
                              {draft.meta.gps ? (
                                <button
                                  type="button"
                                  className="draft-photo__gps"
                                  onClick={() => pickPhotoGps(draft.meta.gps!)}
                                  title="Use these coordinates for the memory"
                                >
                                  <Icon name="mapPin" size={12} />
                                  {formatCoord(draft.meta.gps, 4)}
                                </button>
                              ) : null}
                              {!draft.meta.takenAt && !draft.meta.camera && !draft.meta.gps ? (
                                <span className="draft-photo__noexif">No EXIF found</span>
                              ) : null}
                            </div>
                          )}

                          <input
                            className="text-input text-input--small"
                            type="text"
                            value={draft.caption}
                            onChange={(event) => updateCaption(draft.id, event.target.value)}
                            placeholder="Caption (optional)"
                            aria-label={`Caption for ${draft.file.name}`}
                          />

                          <div className="draft-photo__key">
                            <code title={key}>{key}</code>
                            <button
                              className="icon-button icon-button--mini"
                              type="button"
                              onClick={() => void copyKey(key)}
                              aria-label={`Copy R2 key for ${draft.file.name}`}
                            >
                              <Icon name="copy" size={13} />
                            </button>
                            <button
                              className="icon-button icon-button--mini icon-button--danger"
                              type="button"
                              onClick={() => removeFile(draft.id)}
                              aria-label={`Remove ${draft.file.name}`}
                            >
                              <Icon name="trash" size={13} />
                            </button>
                          </div>
                        </div>
                      </article>
                    )
                  })}
                </div>
              ) : (
                <p className="draft-empty">
                  <Icon name="image" size={15} />
                  No photos attached yet — you can still author a text-only memory.
                </p>
              )}
            </section>

            <section className="draft-section" aria-labelledby="draft-details-title">
              <div className="draft-section__head">
                <span className="draft-step">02</span>
                <div>
                  <h3 id="draft-details-title">Fill in the memory</h3>
                  <p>These fields map directly to the Memory type.</p>
                </div>
              </div>

              <div className="form-grid">
                <label className="field field--wide">
                  <span>Title</span>
                  <input
                    className="text-input"
                    type="text"
                    value={title}
                    onChange={(event) => setTitle(event.target.value)}
                    placeholder="The night we got lost in Lisbon"
                  />
                </label>

                <label className="field">
                  <span>Date</span>
                  <input
                    className="text-input"
                    type="date"
                    value={date}
                    onChange={(event) => setDate(event.target.value)}
                  />
                </label>

                <label className="field">
                  <span>Category</span>
                  <select
                    className="text-input"
                    value={category}
                    onChange={(event) => setCategory(event.target.value as MemoryCategory)}
                  >
                    {CATEGORY_ORDER.map((id) => (
                      <option key={id} value={id}>
                        {CATEGORY_META[id].label}
                      </option>
                    ))}
                  </select>
                </label>

                <label className="field field--wide">
                  <span>Story</span>
                  <textarea
                    className="text-input text-area"
                    rows={4}
                    value={story}
                    onChange={(event) => setStory(event.target.value)}
                    placeholder="The little details you never want to forget…"
                  />
                </label>
              </div>

              <div className="coords-row">
                <label className="field">
                  <span>Latitude</span>
                  <input
                    className="text-input text-input--mono"
                    type="number"
                    step="any"
                    inputMode="decimal"
                    value={latitude}
                    onChange={(event) => setLatitude(event.target.value)}
                    placeholder="48.858370"
                  />
                </label>
                <label className="field">
                  <span>Longitude</span>
                  <input
                    className="text-input text-input--mono"
                    type="number"
                    step="any"
                    inputMode="decimal"
                    value={longitude}
                    onChange={(event) => setLongitude(event.target.value)}
                    placeholder="2.294481"
                  />
                </label>
                <div className="coords-row__actions">
                  <button
                    type="button"
                    className="soft-button"
                    disabled={!gpsPhotos.length}
                    onClick={() => gpsPhotos[0] && pickPhotoGps(gpsPhotos[0].meta.gps!)}
                  >
                    <Icon name="mapPin" size={14} />
                    Use first photo GPS
                  </button>
                  {coordsValid ? (
                    <span className="coords-row__ok">
                      <Icon name="check" size={12} />
                      Picked
                    </span>
                  ) : null}
                </div>
              </div>

              <div className="picker-shell">
                <div className="picker-shell__head">
                  <span>
                    <Icon name="compass" size={14} />
                    Tap the map to refine the pin
                  </span>
                  {pickerPosition ? (
                    <span className="picker-shell__coords">{formatCoord(pickerPosition, 5)}</span>
                  ) : (
                    <span className="picker-shell__coords">No coordinates yet</span>
                  )}
                </div>
                <LocationPicker
                  position={pickerPosition}
                  onPick={(lat, lng) => {
                    setLatitude(lat.toFixed(6))
                    setLongitude(lng.toFixed(6))
                  }}
                />
              </div>

              {category === 'trip' && gpsPhotos.length > 1 ? (
                <label className="check-field">
                  <input
                    type="checkbox"
                    checked={includeRoute}
                    onChange={(event) => setIncludeRoute(event.target.checked)}
                  />
                  <span>
                    Build a route polyline from the {gpsPhotos.length} GPS-tagged photos, in upload
                    order.
                  </span>
                </label>
              ) : null}
            </section>
          </div>

          <aside className="dev-modal__side" aria-label="JSON and R2 upload helper">
            <div className="json-panel">
              <div className="json-panel__head">
                <div>
                  <span className="json-panel__eyebrow">Draft output</span>
                  <h3>memories.json</h3>
                </div>
                <span className={`json-panel__status ${ready ? 'is-ready' : ''}`}>
                  {ready ? 'Ready' : 'Needs details'}
                </span>
              </div>

              {issues.length ? (
                <ul className="json-issues">
                  {issues.map((issue) => (
                    <li key={issue}>
                      <Icon name="alert" size={13} />
                      {issue}
                    </li>
                  ))}
                </ul>
              ) : (
                <p className="json-panel__hint">
                  <Icon name="check" size={13} />
                  Valid entry. Paste it at the end of the memories array.
                </p>
              )}

              <pre className="json-preview" tabIndex={0} aria-label="Draft JSON entry">
                {entryJson}
              </pre>

              <div className="json-actions">
                <button
                  type="button"
                  className="primary-button"
                  onClick={() => void copyJson()}
                  disabled={!ready}
                >
                  <Icon name="copy" size={15} />
                  Copy JSON
                </button>
                <button
                  type="button"
                  className="soft-button"
                  onClick={downloadJson}
                  disabled={!ready}
                >
                  <Icon name="download" size={15} />
                  Download
                </button>
              </div>
            </div>

            <div className="r2-panel">
              <div className="r2-panel__head">
                <span className="r2-panel__icon" aria-hidden="true">
                  <Icon name="route" size={16} />
                </span>
                <div>
                  <h3>Upload to R2</h3>
                  <p>Static Worker, no upload credentials in the browser.</p>
                </div>
              </div>

              <dl className="r2-facts">
                <div>
                  <dt>Public base</dt>
                  <dd>{R2_PUBLIC_URL || 'VITE_R2_PUBLIC_URL not set'}</dd>
                </div>
                <div>
                  <dt>Objects</dt>
                  <dd>{files.length}</dd>
                </div>
              </dl>

              {files.length ? (
                <button type="button" className="soft-button soft-button--wide" onClick={() => void copyAllKeys()}>
                  <Icon name="copy" size={14} />
                  Copy all R2 keys
                </button>
              ) : null}

              <p className="r2-panel__label">Wrangler CLI example</p>
              <pre className="r2-command">{wranglerExample}</pre>
              <button
                type="button"
                className="text-link"
                onClick={() => void copyText(wranglerExample).then((ok) => showToast(ok ? 'Command copied' : 'Could not copy'))}
              >
                <Icon name="copy" size={12} />
                Copy command
              </button>

              <p className="r2-panel__note">
                Or upload the files through the R2 dashboard, preserving each key. Then commit the
                JSON entry to <code>public/data/memories.json</code> and rebuild. The deployed Worker
                only serves <code>dist/</code>.
              </p>
            </div>

            <button type="button" className="danger-link" onClick={resetDraft}>
              <Icon name="refresh" size={13} />
              Clear this draft
            </button>
          </aside>
        </div>

        <footer className="dev-modal__footer">
          <span>
            <Icon name="lock" size={13} />
            Dev-only tooling. Production builds expose no authoring UI.
          </span>
          <div className="dev-modal__footer-actions">
            <button type="button" className="soft-button" onClick={resetDraft}>
              <Icon name="refresh" size={14} />
              Reset
            </button>
            <button type="button" className="primary-button" onClick={onClose}>
              Done
            </button>
          </div>
        </footer>

        {toast ? (
          <div className="toast" role="status" aria-live="polite">
            <Icon name="check" size={14} />
            {toast}
          </div>
        ) : null}
      </div>
    </div>
  )
}
