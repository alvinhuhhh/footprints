import {
  sortMemories,
  toMemory,
  type Memory,
  type MemoryCategory,
  type MemoryPhoto,
} from '../shared/memory.ts'
import type { Env } from './env.ts'

const JSON_HEADERS = { 'Cache-Control': 'no-store', 'Content-Type': 'application/json; charset=utf-8' }

interface MemoryRow {
  id: string
  title: string
  date: string
  category: string
  lat: number
  lng: number
  story: string
}

interface PhotoRow {
  memory_id: string
  src: string
  caption: string | null
  taken_at: string | null
  lat: number | null
  lng: number | null
  camera: string | null
}

function json(value: unknown, status = 200): Response {
  return Response.json(value, { status, headers: JSON_HEADERS })
}

function photoFromRow(row: PhotoRow): MemoryPhoto {
  const photo: MemoryPhoto = { src: row.src }
  if (row.caption !== null) photo.caption = row.caption
  if (row.taken_at !== null) photo.takenAt = row.taken_at
  if (row.lat !== null && row.lng !== null) photo.gps = [row.lat, row.lng]
  if (row.camera !== null) photo.camera = row.camera
  return photo
}

async function readMemories(env: Env): Promise<Memory[]> {
  const [memoryResult, photoResult] = await env.DB.batch([
    env.DB.prepare(
      'SELECT id, title, date, category, lat, lng, story FROM memories ORDER BY date, id',
    ),
    env.DB.prepare(
      'SELECT memory_id, src, caption, taken_at, lat, lng, camera FROM memory_photos ORDER BY memory_id, position',
    ),
  ])

  const memoryRows = memoryResult.results as MemoryRow[]
  const photoRows = photoResult.results as PhotoRow[]

  const photosByMemory = new Map<string, MemoryPhoto[]>()
  for (const row of photoRows) {
    const photos = photosByMemory.get(row.memory_id)
    if (photos) photos.push(photoFromRow(row))
    else photosByMemory.set(row.memory_id, [photoFromRow(row)])
  }

  const memories = memoryRows.map((row): Memory => {
    const memory: Memory = {
      id: row.id,
      title: row.title,
      date: row.date,
      category: row.category as MemoryCategory,
      coords: [row.lat, row.lng],
      story: row.story,
    }

    const photos = photosByMemory.get(row.id)
    if (photos?.length) memory.photos = photos
    return memory
  })

  return sortMemories(memories)
}

function saveStatements(env: Env, memory: Memory): D1PreparedStatement[] {
  const photos = memory.photos ?? []

  return [
    env.DB.prepare(
      `INSERT INTO memories (id, title, date, category, lat, lng, story)
       VALUES (?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT(id) DO UPDATE SET
         title = excluded.title,
         date = excluded.date,
         category = excluded.category,
         lat = excluded.lat,
         lng = excluded.lng,
         story = excluded.story,
         updated_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now')`,
    ).bind(
      memory.id,
      memory.title,
      memory.date,
      memory.category,
      memory.coords[0],
      memory.coords[1],
      memory.story,
    ),
    env.DB.prepare('DELETE FROM memory_photos WHERE memory_id = ?').bind(memory.id),
    ...photos.map((photo, position) =>
      env.DB.prepare(
        `INSERT INTO memory_photos (memory_id, position, src, caption, taken_at, lat, lng, camera)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
      ).bind(
        memory.id,
        position,
        photo.src,
        photo.caption ?? null,
        photo.takenAt ?? null,
        photo.gps?.[0] ?? null,
        photo.gps?.[1] ?? null,
        photo.camera ?? null,
      ),
    ),
    env.DB.prepare('SELECT count(*) AS count FROM memories'),
  ]
}

export async function handleGetMemories(env: Env): Promise<Response> {
  try {
    return json(await readMemories(env))
  } catch (error) {
    console.error('Could not read memories', error)
    return json({ error: 'Could not read memories from D1.' }, 500)
  }
}

export async function handleSaveMemory(request: Request, env: Env): Promise<Response> {
  let body: unknown
  try {
    body = await request.json()
  } catch {
    return json({ error: 'Expected a JSON memory entry.' }, 400)
  }

  const memory = toMemory(body)
  if (!memory) return json({ error: 'That memory is missing required fields.' }, 400)

  try {
    const statements = saveStatements(env, memory)
    const results = await env.DB.batch(statements)
    const count = (results.at(-1)?.results?.[0] as { count?: number } | undefined)?.count ?? 0
    return json({ memory, count })
  } catch (error) {
    console.error('Could not save memory', error)
    return json({ error: 'Could not save the memory to D1.' }, 500)
  }
}

export async function handleDeleteMemory(id: string, env: Env): Promise<Response> {
  if (!id) return json({ error: 'Missing memory id.' }, 400)

  try {
    const results = await env.DB.batch([
      env.DB.prepare('DELETE FROM memory_photos WHERE memory_id = ?').bind(id),
      env.DB.prepare('DELETE FROM memories WHERE id = ?').bind(id),
      env.DB.prepare('SELECT count(*) AS count FROM memories'),
    ])

    const deleted = results[1]?.meta.changes ?? 0
    if (!deleted) return json({ error: 'Memory not found.' }, 404)

    const count = (results[2]?.results?.[0] as { count?: number } | undefined)?.count ?? 0
    return json({ ok: true, count })
  } catch (error) {
    console.error('Could not delete memory', error)
    return json({ error: 'Could not delete the memory from D1.' }, 500)
  }
}
