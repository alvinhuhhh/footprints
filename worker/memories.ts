import seedMemories from './seed-memories.json' with { type: 'json' }
import { parseMemories, sortMemories, toMemory, type Memory } from '../shared/memory.ts'
import type { Env } from './env.ts'

export const MEMORIES_KEY = 'data/memories.json'

const JSON_HEADERS = { 'Cache-Control': 'no-store', 'Content-Type': 'application/json; charset=utf-8' }

function json(value: unknown, status = 200): Response {
  return Response.json(value, { status, headers: JSON_HEADERS })
}

async function readMemories(env: Env): Promise<Memory[]> {
  const object = await env.PHOTOS.get(MEMORIES_KEY)
  if (!object) {
    const seeded = parseMemories(seedMemories)
    await env.PHOTOS.put(MEMORIES_KEY, JSON.stringify(seeded, null, 2), {
      httpMetadata: { contentType: 'application/json; charset=utf-8' },
    })
    return seeded
  }

  return parseMemories(JSON.parse(await object.text()))
}

async function writeMemories(env: Env, memories: Memory[]): Promise<void> {
  await env.PHOTOS.put(MEMORIES_KEY, JSON.stringify(memories, null, 2), {
    httpMetadata: { contentType: 'application/json; charset=utf-8' },
  })
}

export async function handleGetMemories(env: Env): Promise<Response> {
  try {
    return json(await readMemories(env))
  } catch (error) {
    console.error('Could not read memories', error)
    return json({ error: 'Could not read memories from R2.' }, 500)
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
    const memories = await readMemories(env)
    const index = memories.findIndex((item) => item.id === memory.id)
    if (index >= 0) memories[index] = memory
    else memories.push(memory)

    const sorted = sortMemories(memories)
    await writeMemories(env, sorted)
    return json({ memory, count: sorted.length })
  } catch (error) {
    console.error('Could not save memory', error)
    return json({ error: 'Could not save the memory to R2.' }, 500)
  }
}

export async function handleDeleteMemory(id: string, env: Env): Promise<Response> {
  if (!id) return json({ error: 'Missing memory id.' }, 400)

  try {
    const memories = await readMemories(env)
    const next = memories.filter((memory) => memory.id !== id)
    if (next.length === memories.length) return json({ error: 'Memory not found.' }, 404)

    await writeMemories(env, next)
    return json({ ok: true, count: next.length })
  } catch (error) {
    console.error('Could not delete memory', error)
    return json({ error: 'Could not delete the memory from R2.' }, 500)
  }
}
