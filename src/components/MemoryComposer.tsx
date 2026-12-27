import * as L from 'leaflet'
import { useEffect, useRef, useState } from 'react'
import { copyText, downloadText } from '../lib/clipboard'
import { CATEGORY_META, CATEGORY_ORDER } from '../lib/categories'
import { MAP_ATTRIBUTION, MAP_TILE_URL, resolvePhotoSrc } from '../lib/config'
import { readPhotoMetadata } from '../lib/exif'
import { uploadPhoto, saveMemory } from '../lib/api'
import type { PlaceSearchResult } from '../lib/api'
import { searchPlaceNames } from '../lib/places'
import {
  fileBaseName,
  fileExtension,
  formatBytes,
  formatTimestamp,
  isValidLatLng,
  slugify,
  toDateInputValue,
} from '../lib/format'
import { isHeicFile } from '../lib/heic'
import type { Memory, MemoryCategory, MemoryPhoto, PhotoMetadata } from '../types'
import { PhotoImage } from './PhotoImage'
import { PlaceName } from './PlaceName'
import { Icon } from './icons'

const ACCEPTED_FILES = /\.(?:heic|heif|jpe?g|webp)$/i
const ACCEPT_ATTRIBUTE = '.heic,.heif,.jpg,.jpeg,.webp,image/heic,image/heif,image/jpeg,image/webp'
const MAX_FILES = 12
const MAX_FILE_BYTES = 25 * 1024 * 1024

interface DraftFile {
  id: string
  file: File
  previewUrl: string
  suffix: string
  heic: boolean
  parsing: boolean
  meta: PhotoMetadata
  caption: string
}

interface ExistingPhoto {
  id: string
  src: string
  caption: string
  takenAt?: string
  gps?: [number, number]
  camera?: string
}

interface MemoryComposerProps {
  /** When provided, the composer edits this memory instead of creating a new one. */
  memory?: Memory
  onClose: () => void
  onSaved: () => void
}

type UploadState = 'uploading' | 'done'

function toExistingPhoto(photo: MemoryPhoto, index: number): ExistingPhoto {
  return {
    id: `existing-${index}`,
    src: photo.src,
    caption: photo.caption ?? '',
    ...(photo.takenAt ? { takenAt: photo.takenAt } : {}),
    ...(photo.gps ? { gps: photo.gps } : {}),
    ...(photo.camera ? { camera: photo.camera } : {}),
  }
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

function buildObjectKey(file: File, date: string, title: string, suffix: string): string {
  const isoDate = /^\d{4}-\d{2}-\d{2}$/.test(date) ? date : fallbackDate()
  const [year, month, day] = isoDate.split('-')
  const extension = fileExtension(file.name) || 'jpg'
  const folder = slugify(title) || 'memory'
  const base = slugify(fileBaseName(file.name)) || 'photo'
  return `photos/${year}/${month}/${day}/${folder}/${base}-${suffix}.${extension}`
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

  return <div className="draft-picker" ref={element} aria-label="Pick a place on the map" />
}

export function MemoryComposer({ memory, onClose, onSaved }: MemoryComposerProps) {
  const isEditing = Boolean(memory)
  const [title, setTitle] = useState(() => memory?.title ?? '')
  const [date, setDate] = useState(() => memory?.date ?? '')
  const [category, setCategory] = useState<MemoryCategory>(() => memory?.category ?? 'date')
  const [story, setStory] = useState(() => memory?.story ?? '')
  const [latitude, setLatitude] = useState(() =>
    memory ? String(memory.coords[0]) : '',
  )
  const [longitude, setLongitude] = useState(() =>
    memory ? String(memory.coords[1]) : '',
  )
  const [placeQuery, setPlaceQuery] = useState('')
  const [placeResults, setPlaceResults] = useState<PlaceSearchResult[]>([])
  const [placeSearching, setPlaceSearching] = useState(false)
  const [placeSearched, setPlaceSearched] = useState(false)
  const [placeSearchError, setPlaceSearchError] = useState('')
  const [existingPhotos, setExistingPhotos] = useState<ExistingPhoto[]>(() =>
    (memory?.photos ?? []).map(toExistingPhoto),
  )
  const [files, setFiles] = useState<DraftFile[]>([])
  const [dragOver, setDragOver] = useState(false)
  const [fileError, setFileError] = useState('')
  const [toast, setToast] = useState('')
  const [publishing, setPublishing] = useState(false)
  const [publishStep, setPublishStep] = useState('')
  const [publishError, setPublishError] = useState('')
  const [uploads, setUploads] = useState<Record<string, UploadState>>({})

  const fileInput = useRef<HTMLInputElement>(null)
  const objectUrls = useRef<Set<string>>(new Set())
  const toastTimer = useRef<number | undefined>(undefined)
  const onCloseRef = useRef(onClose)
  const placeSearchId = useRef(0)
  const [draftId, setDraftId] = useState(() =>
    crypto.randomUUID().replace(/-/g, '').slice(0, 8),
  )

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
      placeSearchId.current += 1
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

    const supported = incoming.filter((file) => ACCEPTED_FILES.test(file.name))
    const tooLarge = supported.filter((file) => file.size > MAX_FILE_BYTES)
    const accepted = supported.filter((file) => file.size <= MAX_FILE_BYTES)
    const unsupported = incoming.length - supported.length
    const room = Math.max(0, MAX_FILES - existingPhotos.length - files.length)
    const chosen = accepted.slice(0, room)

    const messages: string[] = []
    if (unsupported > 0) {
      messages.push(
        `${unsupported} file${unsupported === 1 ? '' : 's'} skipped. Use JPG, HEIC, or WebP.`,
      )
    }
    if (tooLarge.length > 0) {
      messages.push(
        `${tooLarge.length} photo${tooLarge.length === 1 ? '' : 's'} over 25 MB ${tooLarge.length === 1 ? 'was' : 'were'} skipped.`,
      )
    }
    if (accepted.length > room) {
      messages.push(`You can attach up to ${MAX_FILES} photos to one memory.`)
    }
    setFileError(messages.join(' '))

    if (!chosen.length) return

    const drafts: DraftFile[] = chosen.map((file) => {
      const previewUrl = URL.createObjectURL(file)
      objectUrls.current.add(previewUrl)
      return {
        id: nextDraftId(),
        file,
        previewUrl,
        suffix: crypto.randomUUID().replace(/-/g, '').slice(0, 8),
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

  function updateExistingCaption(id: string, caption: string) {
    setExistingPhotos((current) =>
      current.map((photo) => (photo.id === id ? { ...photo, caption } : photo)),
    )
  }

  function removeExistingPhoto(id: string) {
    setExistingPhotos((current) => current.filter((photo) => photo.id !== id))
  }

  function pickPhotoGps(gps: [number, number]) {
    setLatitude(gps[0].toFixed(6))
    setLongitude(gps[1].toFixed(6))
  }

  function pickSearchResult(result: PlaceSearchResult) {
    setLatitude(result.lat.toFixed(6))
    setLongitude(result.lng.toFixed(6))
    setPlaceResults([])
    setPlaceSearched(false)
    setPlaceSearchError('')
    setPlaceQuery(result.placeName.slice(0, 200))
  }

  async function searchByPlaceName() {
    const query = placeQuery.trim()
    if (query.length < 2) return
    const searchId = ++placeSearchId.current
    setPlaceSearching(true)
    setPlaceSearchError('')
    setPlaceSearched(false)
    setPlaceResults([])
    try {
      const results = await searchPlaceNames(query)
      if (searchId !== placeSearchId.current) return
      setPlaceResults(results)
      setPlaceSearched(true)
    } catch (error) {
      if (searchId !== placeSearchId.current) return
      setPlaceResults([])
      setPlaceSearchError(
        error instanceof Error ? error.message : 'Could not search for places.',
      )
      setPlaceSearched(true)
    } finally {
      if (searchId === placeSearchId.current) setPlaceSearching(false)
    }
  }

  function resetDraft() {
    objectUrls.current.forEach((url) => URL.revokeObjectURL(url))
    objectUrls.current.clear()
    setDraftId(crypto.randomUUID().replace(/-/g, '').slice(0, 8))
    setFiles([])
    setExistingPhotos((memory?.photos ?? []).map(toExistingPhoto))
    setTitle(memory?.title ?? '')
    setDate(memory?.date ?? '')
    setCategory(memory?.category ?? 'date')
    setStory(memory?.story ?? '')
    setLatitude(memory ? String(memory.coords[0]) : '')
    setLongitude(memory ? String(memory.coords[1]) : '')
    placeSearchId.current += 1
    setPlaceQuery('')
    setPlaceResults([])
    setPlaceSearching(false)
    setPlaceSearched(false)
    setPlaceSearchError('')
    setFileError('')
    setPublishError('')
    setPublishStep('')
    setUploads({})
    setPublishing(false)
    showToast(isEditing ? 'Changes discarded' : 'Cleared')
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

  const keyFor = (draft: DraftFile) =>
    buildObjectKey(draft.file, date, title, draft.suffix)
  const gpsLocations: [number, number][] = [
    ...existingPhotos.flatMap((photo) => (photo.gps ? [photo.gps] : [])),
    ...files.flatMap((draft) => (draft.meta.gps ? [draft.meta.gps] : [])),
  ]

  const entry: Memory = {
    id: memory?.id ?? `${slugify(title || 'memory')}-${date || 'undated'}-${draftId}`,
    title: title.trim() || 'Untitled memory',
    date,
    category,
    coords: coordsValid ? coords : [0, 0],
    story: story.trim(),
  }

  const entryPhotos = [
    ...existingPhotos.map((photo) => ({
      src: photo.src,
      ...(photo.caption.trim() ? { caption: photo.caption.trim() } : {}),
      ...(photo.takenAt ? { takenAt: photo.takenAt } : {}),
      ...(photo.gps ? { gps: photo.gps } : {}),
      ...(photo.camera ? { camera: photo.camera } : {}),
    })),
    ...files.map((draft) => ({
      src: keyFor(draft),
      ...(draft.caption.trim() ? { caption: draft.caption.trim() } : {}),
      ...(draft.meta.takenAt ? { takenAt: draft.meta.takenAt } : {}),
      ...(draft.meta.gps ? { gps: draft.meta.gps } : {}),
      ...(draft.meta.camera ? { camera: draft.meta.camera } : {}),
    })),
  ]
  if (entryPhotos.length) entry.photos = entryPhotos

  const entryJson = JSON.stringify(entry, null, 2)
  const issues: string[] = []
  if (!title.trim()) issues.push('Add a title.')
  if (!date) issues.push('Pick the memory date.')
  if (!coordsValid) issues.push('Pick the place on the map, or use the photo location.')
  const ready = issues.length === 0
  const totalBytes = files.reduce((sum, draft) => sum + draft.file.size, 0)

  async function copyJson() {
    if (!ready) return
    const ok = await copyText(entryJson)
    showToast(ok ? 'Details copied' : 'Could not copy automatically')
  }

  function downloadJson() {
    if (!ready) return
    downloadText(`memory-${slugify(title || 'draft')}.json`, `${entryJson}\n`)
    showToast('File downloaded')
  }

  async function publish() {
    if (!ready || publishing) return

    setPublishing(true)
    setPublishError('')
    setPublishStep(
      files.length ? 'Uploading photos…' : isEditing ? 'Saving changes…' : 'Saving memory…',
    )

    try {
      for (const draft of files) {
        setPublishStep(`Uploading ${draft.file.name}…`)
        setUploads((current) => ({ ...current, [draft.id]: 'uploading' }))
        await uploadPhoto(draft.file, keyFor(draft))
        setUploads((current) => ({ ...current, [draft.id]: 'done' }))
      }

      setPublishStep(isEditing ? 'Saving changes…' : 'Saving memory…')
      await saveMemory(entry)
      showToast(isEditing ? 'Memory updated' : 'Memory saved')
      onSaved()
      onClose()
    } catch (error) {
      setPublishStep('')
      setPublishError(error instanceof Error ? error.message : 'Could not save this memory.')
      setPublishing(false)
    }
  }

  const hasPhotos = files.length > 0 || existingPhotos.length > 0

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
              Admin studio
            </span>
            <h2 id="dev-modal-title">{isEditing ? 'Edit memory' : 'Add a memory'}</h2>
            <p>
              {isEditing
                ? 'Update the story, swap photos, or move the pin. Everything stays private to the two of you.'
                : 'Add photos, pick the place, and tell the story. Everything stays private to the two of you.'}
            </p>
          </div>
          <button className="icon-button" type="button" onClick={onClose} aria-label="Close composer">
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
                  <p>JPG, HEIC, or WebP — up to {MAX_FILES} per memory.</p>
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
                <strong>Drop photos here</strong>
                <span>or click to choose files</span>
                <small>JPG, HEIC, or WebP up to 25 MB each. Date and place are read from the photo automatically.</small>
              </div>

              <input
                ref={fileInput}
                className="sr-only"
                type="file"
                accept={ACCEPT_ATTRIBUTE}
                multiple
                aria-label="Choose photos for this memory"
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

              {existingPhotos.length ? (
                <div className="draft-photo-list">
                  {existingPhotos.map((photo) => (
                    <article className="draft-photo" key={photo.id}>
                      <div className="draft-photo__thumb">
                        <PhotoImage
                          src={resolvePhotoSrc(photo.src)}
                          alt={photo.caption || title || 'Saved memory photo'}
                          eager
                        />
                        <span className="draft-photo__type">
                          {fileExtension(photo.src).toUpperCase() || 'IMG'}
                        </span>
                      </div>

                      <div className="draft-photo__body">
                        <div className="draft-photo__name">
                          <strong>Saved photo</strong>
                          <span>Already uploaded</span>
                        </div>

                        <div className="draft-photo__meta">
                          {photo.takenAt ? (
                            <span>
                              <Icon name="clock" size={12} />
                              {formatTimestamp(photo.takenAt)}
                            </span>
                          ) : null}
                          {photo.camera ? (
                            <span>
                              <Icon name="camera" size={12} />
                              {photo.camera}
                            </span>
                          ) : null}
                          {photo.gps ? (
                            <button
                              type="button"
                              className="draft-photo__gps"
                              onClick={() => pickPhotoGps(photo.gps!)}
                              title="Use this place for the memory"
                            >
                              <Icon name="mapPin" size={12} />
                              <PlaceName coords={photo.gps!} precision={4} />
                            </button>
                          ) : null}
                          {!photo.takenAt && !photo.camera && !photo.gps ? (
                            <span className="draft-photo__noexif">No photo details saved</span>
                          ) : null}
                        </div>

                        <input
                          className="text-input text-input--small"
                          type="text"
                          value={photo.caption}
                          onChange={(event) => updateExistingCaption(photo.id, event.target.value)}
                          placeholder="Caption (optional)"
                          aria-label="Caption for saved photo"
                        />

                        <div className="draft-photo__actions">
                          <button
                            className="icon-button icon-button--mini icon-button--danger"
                            type="button"
                            onClick={() => removeExistingPhoto(photo.id)}
                            aria-label="Remove saved photo"
                          >
                            <Icon name="trash" size={13} />
                          </button>
                        </div>
                      </div>
                    </article>
                  ))}
                </div>
              ) : null}

              {files.length ? (
                <div className="draft-photo-list">
                  {files.map((draft) => {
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
                              Reading photo details…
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
                                  title="Use this place for the memory"
                                >
                                  <Icon name="mapPin" size={12} />
                                  <PlaceName coords={draft.meta.gps!} precision={4} />
                                </button>
                              ) : null}
                              {!draft.meta.takenAt && !draft.meta.camera && !draft.meta.gps ? (
                                <span className="draft-photo__noexif">No photo details found</span>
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

                          <div className="draft-photo__actions">
                            {uploads[draft.id] === 'uploading' ? (
                              <span className="draft-photo__upload">
                                <span className="spinner" aria-hidden="true" />
                              </span>
                            ) : null}
                            {uploads[draft.id] === 'done' ? (
                              <span className="draft-photo__uploaded" title="Uploaded">
                                <Icon name="check" size={13} />
                              </span>
                            ) : null}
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
              ) : !hasPhotos ? (
                <p className="draft-empty">
                  <Icon name="image" size={15} />
                  No photos attached yet — you can still author a text-only memory.
                </p>
              ) : null}
            </section>

            <section className="draft-section" aria-labelledby="draft-details-title">
              <div className="draft-section__head">
                <span className="draft-step">02</span>
                <div>
                  <h3 id="draft-details-title">Fill in the memory</h3>
                  <p>The little details that make it yours.</p>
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

              <div className="place-search">
                <label className="place-search__label" htmlFor="memory-place-search">
                  Search by place name
                </label>
                <form
                  className="place-search__form"
                  onSubmit={(event) => {
                    event.preventDefault()
                    void searchByPlaceName()
                  }}
                >
                  <input
                    id="memory-place-search"
                    className="text-input"
                    type="search"
                    value={placeQuery}
                    onChange={(event) => setPlaceQuery(event.target.value)}
                    placeholder="Eiffel Tower, Paris"
                    autoComplete="off"
                    maxLength={200}
                  />
                  <button
                    className="soft-button"
                    type="submit"
                    disabled={placeQuery.trim().length < 2 || placeSearching}
                  >
                    {placeSearching ? (
                      <span className="spinner" aria-hidden="true" />
                    ) : (
                      <Icon name="compass" size={14} />
                    )}
                    {placeSearching ? 'Searching…' : 'Search'}
                  </button>
                </form>

                {placeSearchError ? (
                  <p className="form-message form-message--error" role="alert">
                    <Icon name="alert" size={14} />
                    {placeSearchError}
                  </p>
                ) : null}

                <div className="place-search__status" aria-live="polite">
                  {placeResults.length ? (
                    <ul className="place-search__results" aria-label="Place search results">
                      {placeResults.map((result, index) => (
                        <li key={`${result.lat}-${result.lng}-${index}`}>
                          <button
                            className="place-search__result"
                            type="button"
                            onClick={() => pickSearchResult(result)}
                          >
                            <Icon name="mapPin" size={13} />
                            <span>{result.placeName}</span>
                          </button>
                        </li>
                      ))}
                    </ul>
                  ) : placeSearched && !placeSearching && !placeSearchError ? (
                    <p className="place-search__empty">
                      No matching places found. Use the coordinates below as a backup.
                    </p>
                  ) : null}
                </div>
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
                    disabled={!gpsLocations.length}
                    onClick={() => gpsLocations[0] && pickPhotoGps(gpsLocations[0])}
                  >
                    <Icon name="mapPin" size={14} />
                    Use photo location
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
                    <span className="picker-shell__coords">
                      <PlaceName coords={pickerPosition!} precision={5} />
                    </span>
                  ) : (
                    <span className="picker-shell__coords">No place picked yet</span>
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
            </section>
          </div>

          <aside className="dev-modal__side" aria-label="Publish controls">
            <div className="json-panel">
              <div className="json-panel__head">
                <div>
                  <span className="json-panel__eyebrow">
                    {isEditing ? 'Ready to update' : 'Ready to publish'}
                  </span>
                  <h3>{isEditing ? 'Save changes' : 'Save this memory'}</h3>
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
                  Your photos and story will appear on the map.
                </p>
              )}

              <dl className="publish-facts">
                <div>
                  <dt>Photos</dt>
                  <dd>{existingPhotos.length + files.length}</dd>
                </div>
                <div>
                  <dt>Upload size</dt>
                  <dd>{formatBytes(totalBytes)}</dd>
                </div>
              </dl>

              {files.length ? (
                <ul className="upload-list" aria-label="Upload progress">
                  {files.map((draft) => {
                    const state = uploads[draft.id]
                    return (
                      <li className="upload-row" data-state={state ?? 'pending'} key={draft.id}>
                        <span className="upload-row__icon" aria-hidden="true">
                          {state === 'uploading' ? (
                            <span className="spinner" />
                          ) : state === 'done' ? (
                            <Icon name="check" size={12} />
                          ) : (
                            <Icon name="image" size={12} />
                          )}
                        </span>
                        <span className="upload-row__name" title={draft.file.name}>
                          {draft.file.name}
                        </span>
                        <span className="upload-row__state">
                          {state === 'uploading' ? 'Uploading' : state === 'done' ? 'Uploaded' : 'Waiting'}
                        </span>
                      </li>
                    )
                  })}
                </ul>
              ) : null}

              {publishing && publishStep ? (
                <p className="publish-status" role="status">
                  <span className="spinner" aria-hidden="true" />
                  {publishStep}
                </p>
              ) : null}

              {publishError ? (
                <p className="form-message form-message--error" role="alert">
                  <Icon name="alert" size={14} />
                  {publishError}
                </p>
              ) : null}

              <div className="json-actions">
                <button
                  type="button"
                  className="primary-button"
                  onClick={() => void publish()}
                  disabled={!ready || publishing}
                >
                  {publishing ? (
                    <span className="spinner spinner--on-dark" aria-hidden="true" />
                  ) : (
                    <Icon name="upload" size={15} />
                  )}
                  {publishing ? 'Saving…' : isEditing ? 'Save changes' : 'Upload & save'}
                </button>
                <button
                  type="button"
                  className="soft-button"
                  onClick={() => void copyJson()}
                  disabled={!ready || publishing}
                >
                  <Icon name="copy" size={15} />
                  Copy details
                </button>
                <button
                  type="button"
                  className="soft-button"
                  onClick={downloadJson}
                  disabled={!ready || publishing}
                >
                  <Icon name="download" size={14} />
                  Download
                </button>
              </div>

              <p className="json-panel__hint">
                <Icon name="lock" size={13} />
                Photos and memories are private. Only people with the PIN can open them.
              </p>
            </div>

            <button type="button" className="danger-link" onClick={resetDraft}>
              <Icon name="refresh" size={13} />
              Start over
            </button>
          </aside>
        </div>

        <footer className="dev-modal__footer">
          <span>
            <Icon name="lock" size={13} />
            Shared admin studio. Both of you can add memories.
          </span>
          <div className="dev-modal__footer-actions">
            <button type="button" className="soft-button" onClick={resetDraft}>
              <Icon name="refresh" size={14} />
              Reset
            </button>
            <button
              type="button"
              className="primary-button"
              onClick={() => void publish()}
              disabled={!ready || publishing}
            >
              {publishing ? (
                <span className="spinner spinner--on-dark" aria-hidden="true" />
              ) : (
                <Icon name="upload" size={15} />
              )}
              {publishing ? 'Saving…' : isEditing ? 'Save changes' : 'Upload & save'}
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
