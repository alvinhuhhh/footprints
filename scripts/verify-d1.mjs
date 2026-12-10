#!/usr/bin/env node
// Verify that D1 contains exactly the memories and photos from the live export.
//
// Usage:
//   node scripts/verify-d1.mjs [input.json] [options]
//
// Defaults: backup/memories.live.json, remote database "footprints-db".
// Prints every missing, extra, or changed memory and exits non-zero on mismatch.
//
// R2 orphan cleanup is opt-in and always runs only after D1 verification passes:
//   --check-orphans    List R2 and report photos not referenced by any D1 memory
//   --delete-orphans   Delete those unreferenced photos (implies --check-orphans)
//
// Cleanup needs CLOUDFLARE_ACCOUNT_ID and CLOUDFLARE_API_TOKEN with R2 object
// read/list + delete permissions for the bucket.
//
// Post-cutover, D1 is the source of truth: the referenced-photo set comes from
// the rows just read from D1, not from the migration snapshot.

import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { existsSync, readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { normalizeMemories } from './lib/memories.mjs'
import {
  classifyOrphans,
  deleteR2Objects,
  formatBytes,
  listR2Objects,
  referencedR2Keys,
  writeOrphanManifest,
} from './lib/r2.mjs'

const DEFAULTS = {
  input: 'backup/memories.live.json',
  database: 'footprints-db',
  local: false,
  wrangler: null,
  bucket: process.env.R2_BUCKET ?? 'footprints-photos',
  checkOrphans: false,
  deleteOrphans: false,
  forceLocalDelete: false,
}

function printHelp() {
  console.log(`Usage: node scripts/verify-d1.mjs [input.json] [options]

Options:
  --local             Verify the local D1 database instead of the remote one
  --db <name>         D1 database name or binding (default: footprints-db)
  --wrangler <path>   Explicit path to the wrangler binary
  --check-orphans     Report R2 photos not referenced by any D1 memory
  --delete-orphans    Delete unreferenced photos (implies --check-orphans)
  --bucket <name>     R2 bucket (default: R2_BUCKET or footprints-photos)
  -h, --help          Show this help

Orphan cleanup requires CLOUDFLARE_ACCOUNT_ID and CLOUDFLARE_API_TOKEN.
Deleting based on a local D1 database is refused unless --force-local-delete
is passed, because local rows may not match production.`) 
}

function parseArgs(argv) {
  const options = { ...DEFAULTS }

  for (let index = 0; index < argv.length; index += 1) {
    const arg = argv[index]
    if (arg === '--local') options.local = true
    else if (arg === '--remote') options.local = false
    else if (arg === '--db') options.database = requireValue(argv, ++index, '--db')
    else if (arg === '--wrangler') options.wrangler = requireValue(argv, ++index, '--wrangler')
    else if (arg === '--bucket') options.bucket = requireValue(argv, ++index, '--bucket')
    else if (arg === '--check-orphans') options.checkOrphans = true
    else if (arg === '--delete-orphans') {
      options.checkOrphans = true
      options.deleteOrphans = true
    } else if (arg === '--force-local-delete') {
      options.forceLocalDelete = true
    } else if (arg === '-h' || arg === '--help') {
      printHelp()
      process.exit(0)
    } else if (arg.startsWith('-')) {
      throw new Error(`Unknown option "${arg}"`)
    } else {
      options.input = arg
    }
  }

  return options
}

function requireValue(argv, index, flag) {
  const value = argv[index]
  if (!value || value.startsWith('--')) throw new Error(`${flag} requires a value`)
  return value
}

function resolveWrangler(override) {
  if (override) return { command: override, prefix: [] }

  const localBinary = resolve('node_modules/.bin/wrangler')
  if (existsSync(localBinary)) return { command: localBinary, prefix: [] }

  return { command: 'npx', prefix: ['wrangler'] }
}

function executeSql(sql, options, wrangler) {
  const target = options.local ? '--local' : '--remote'
  const args = [
    ...wrangler.prefix,
    'd1',
    'execute',
    options.database,
    target,
    '--json',
    '--command',
    sql,
  ]

  try {
    return execFileSync(wrangler.command, args, {
      encoding: 'utf8',
      maxBuffer: 64 * 1024 * 1024,
      stdio: ['ignore', 'pipe', 'pipe'],
    })
  } catch (error) {
    const stderr = error.stderr?.toString().trim()
    throw new Error(
      `wrangler d1 execute failed${stderr ? `:\n${stderr}` : ''}`,
    )
  }
}

function parseRows(output) {
  let parsed
  try {
    parsed = JSON.parse(output)
  } catch {
    throw new Error(`Could not parse wrangler --json output:\n${output.slice(0, 2000)}`)
  }

  const batches = Array.isArray(parsed) ? parsed : [parsed]
  return batches.flatMap((batch) =>
    Array.isArray(batch?.results) ? batch.results : [],
  )
}

function reconstruct(memoryRows, photoRows) {
  const memories = new Map()

  for (const row of memoryRows) {
    memories.set(row.id, {
      id: row.id,
      title: row.title,
      date: row.date,
      category: row.category,
      coords: [Number(row.lat), Number(row.lng)],
      story: row.story ?? '',
      photos: [],
    })
  }

  for (const row of photoRows) {
    const memory = memories.get(row.memory_id)
    if (!memory) {
      throw new Error(`memory_photos references unknown memory "${row.memory_id}"`)
    }

    const hasLat = row.lat !== null && row.lat !== undefined
    const hasLng = row.lng !== null && row.lng !== undefined
    if (hasLat !== hasLng) {
      throw new Error(`photo "${row.src}" has only one of lat/lng`)
    }

    const photo = { src: row.src }
    if (row.caption !== null && row.caption !== undefined) photo.caption = row.caption
    if (row.taken_at !== null && row.taken_at !== undefined) photo.takenAt = row.taken_at
    if (hasLat) photo.gps = [Number(row.lat), Number(row.lng)]
    if (row.camera !== null && row.camera !== undefined) photo.camera = row.camera
    memory.photos.push(photo)
  }

  return [...memories.values()].sort((a, b) => a.id.localeCompare(b.id))
}

function compare(expected, actual) {
  const expectedById = new Map(expected.map((memory) => [memory.id, memory]))
  const actualById = new Map(actual.map((memory) => [memory.id, memory]))
  const problems = []

  for (const id of expectedById.keys()) {
    if (!actualById.has(id)) problems.push(`missing in D1: ${id}`)
  }
  for (const id of actualById.keys()) {
    if (!expectedById.has(id)) problems.push(`unexpected in D1: ${id}`)
  }

  for (const [id, memory] of expectedById) {
    const stored = actualById.get(id)
    if (!stored) continue

    const expectedJson = JSON.stringify(memory)
    const actualJson = JSON.stringify(stored)
    if (expectedJson !== actualJson) {
      problems.push(
        `different: ${id}\n  source: ${truncate(expectedJson)}\n  d1:     ${truncate(actualJson)}`,
      )
    }
  }

  return problems
}

function truncate(value, limit = 600) {
  return value.length <= limit ? value : `${value.slice(0, limit)}…`
}

function countPhotos(memories) {
  return memories.reduce((total, memory) => total + memory.photos.length, 0)
}

function describeObject(object) {
  return {
    key: object.key,
    size: object.size ?? null,
    etag: object.etag ?? null,
    lastModified: object.last_modified ?? null,
  }
}

async function runOrphanCheck(memories, sourceInfo, options) {
  const accountId = process.env.CLOUDFLARE_ACCOUNT_ID
  const apiToken = process.env.CLOUDFLARE_API_TOKEN
  const apiBase = process.env.CLOUDFLARE_API_BASE_URL

  if (!accountId || !apiToken) {
    console.error('\nCannot scan R2: set CLOUDFLARE_ACCOUNT_ID and CLOUDFLARE_API_TOKEN.')
    console.error('The token needs R2 object read/list and delete permissions for the bucket.')
    return true
  }

  if (options.deleteOrphans && options.local && !options.forceLocalDelete) {
    console.error('\nRefusing to delete R2 objects based on the local D1 database.')
    console.error('Local rows may not match production. Run without --local after')
    console.error('verifying the remote database, or pass --force-local-delete to override.')
    return true
  }

  console.log(`\nR2: bucket "${options.bucket}", prefix "photos/"`)

  const objects = await listR2Objects({
    accountId,
    apiToken,
    apiBase,
    bucket: options.bucket,
    prefix: 'photos/',
  })

  const referenced = new Set(
    [...referencedR2Keys(memories)].filter((key) => key.startsWith('photos/')),
  )
  const { deletable, unrecognized, missingReferenced } = classifyOrphans(objects, referenced)
  const orphanBytes = deletable.reduce((total, object) => total + (object.size ?? 0), 0)

  console.log(`D1 memories:            ${memories.length}`)
  console.log(`Referenced photo keys: ${referenced.size}`)
  console.log(`Objects under photos/:  ${objects.length}`)
  console.log(`Orphaned photos:        ${deletable.length} (${formatBytes(orphanBytes)})`)

  if (unrecognized.length > 0) {
    console.warn(
      `\nWARNING: ${unrecognized.length} unreferenced object(s) under photos/ do not match the app's photo-key shape.`,
    )
    console.warn('They are reported in the manifest but will NOT be deleted automatically:')
    for (const object of unrecognized.slice(0, 20)) console.warn(`- ${object.key}`)
    if (unrecognized.length > 20) console.warn(`- …and ${unrecognized.length - 20} more`)
  }

  if (missingReferenced.length > 0) {
    console.warn(
      `\nWARNING: ${missingReferenced.length} referenced photo key(s) are missing from R2.`,
    )
    for (const key of missingReferenced.slice(0, 20)) console.warn(`- ${key}`)
    if (missingReferenced.length > 20) console.warn(`- …and ${missingReferenced.length - 20} more`)
  }

  if (deletable.length > 0) {
    console.log('\nUnreferenced photos:')
    for (const object of deletable.slice(0, 40)) {
      console.log(`- ${object.key} (${formatBytes(object.size ?? 0)})`)
    }
    if (deletable.length > 40) console.log(`- …and ${deletable.length - 40} more`)
  }

  const manifestPath = writeOrphanManifest({
    generatedAt: new Date().toISOString(),
    action: options.deleteOrphans ? 'delete' : 'dry-run',
    source: sourceInfo.input,
    sourceSha256: sourceInfo.hash,
    database: options.database,
    databaseTarget: options.local ? 'local' : 'remote',
    memoryCount: memories.length,
    bucket: options.bucket,
    prefix: 'photos/',
    referencedCount: referenced.size,
    scannedCount: objects.length,
    orphaned: deletable.map(describeObject),
    unrecognized: unrecognized.map(describeObject),
    missingReferenced,
  })
  console.log(`\nManifest: ${manifestPath}`)

  if (!options.deleteOrphans) {
    console.log('DRY RUN: no objects deleted. Re-run with --delete-orphans to remove them.')
    return false
  }

  if (deletable.length === 0) {
    console.log('Nothing to delete.')
    return false
  }

  console.log(`\nDeleting ${deletable.length} orphaned photo(s)…`)
  const result = await deleteR2Objects(
    { accountId, apiToken, apiBase, bucket: options.bucket },
    deletable.map((object) => object.key),
  )

  if (result.errors.length > 0) {
    console.error(`The delete request reported ${result.errors.length} error(s):`)
    for (const error of result.errors.slice(0, 10)) console.error(`- ${error}`)
    if (result.errors.length > 10) {
      console.error(`- …and ${result.errors.length - 10} more`)
    }
  }

  const remainingObjects = await listR2Objects({
    accountId,
    apiToken,
    apiBase,
    bucket: options.bucket,
    prefix: 'photos/',
  })
  const remainingScan = classifyOrphans(remainingObjects, referenced)

  if (remainingScan.deletable.length > 0) {
    console.error(
      `\nFAIL: ${remainingScan.deletable.length} orphaned photo(s) still exist after deletion.`,
    )
    for (const object of remainingScan.deletable.slice(0, 20)) {
      console.error(`- ${object.key}`)
    }
    if (remainingScan.deletable.length > 20) {
      console.error(`- …and ${remainingScan.deletable.length - 20} more`)
    }
    return true
  }

  if (remainingScan.unrecognized.length > 0) {
    console.warn(
      `\n${remainingScan.unrecognized.length} unreferenced object(s) remain because they do not match the app's photo-key shape:`,
    )
    for (const object of remainingScan.unrecognized.slice(0, 20)) {
      console.warn(`- ${object.key}`)
    }
    if (remainingScan.unrecognized.length > 20) {
      console.warn(`- …and ${remainingScan.unrecognized.length - 20} more`)
    }
  }

  console.log(
    `Cleanup complete: ${remainingObjects.length} object(s) under photos/, no deletable orphans remain.`,
  )
  return false
}

async function main() {
  const options = parseArgs(process.argv.slice(2))
  const raw = readFileSync(options.input, 'utf8')
  const sourceHash = createHash('sha256').update(raw).digest('hex')
  const expected = normalizeMemories(JSON.parse(raw))
  const wrangler = resolveWrangler(options.wrangler)

  const memoryRows = parseRows(
    executeSql(
      'SELECT id, title, date, category, lat, lng, story FROM memories ORDER BY id;',
      options,
      wrangler,
    ),
  )
  const photoRows = parseRows(
    executeSql(
      'SELECT memory_id, position, src, caption, taken_at, lat, lng, camera FROM memory_photos ORDER BY memory_id, position;',
      options,
      wrangler,
    ),
  )

  const actual = reconstruct(memoryRows, photoRows)
  const problems = compare(expected, actual)

  const expectedPhotos = countPhotos(expected)
  const actualPhotos = countPhotos(actual)
  if (expectedPhotos !== actualPhotos) {
    problems.push(`photo count differs: source ${expectedPhotos}, D1 ${actualPhotos}`)
  }

  const target = options.local ? 'local' : 'remote'
  console.log(`Source: ${options.input}`)
  console.log(`D1:     ${options.database} (${target})`)
  console.log(`Rows:   ${actual.length} memories, ${actualPhotos} photos`)
  console.log(`Expect: ${expected.length} memories, ${expectedPhotos} photos`)

  if (problems.length > 0) {
    console.error(`\nFAIL: ${problems.length} problem(s) found`)
    for (const problem of problems.slice(0, 20)) console.error(`- ${problem}`)
    if (problems.length > 20) console.error(`- …and ${problems.length - 20} more`)
    if (options.checkOrphans || options.deleteOrphans) {
      console.error('Skipping the R2 orphan check because D1 verification failed.')
    }
    process.exit(1)
  }

  console.log('\nPASS: D1 matches the source export exactly.')

  if (options.checkOrphans || options.deleteOrphans) {
    const orphanCheckFailed = await runOrphanCheck(
      actual,
      { input: options.input, hash: sourceHash },
      options,
    )
    if (orphanCheckFailed) process.exit(1)
  }
}

main().catch((error) => {
  console.error(`Verification failed: ${error.message}`)
  process.exit(1)
})
