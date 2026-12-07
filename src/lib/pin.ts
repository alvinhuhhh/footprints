import { APP_PIN_HASH, DEV_FALLBACK_PIN, IS_DEV } from './config'

export const PIN_LENGTH = 4
export const PIN_PATTERN = /^\d{4}$/
export const UNLOCK_STORAGE_KEY = 'footprints.unlocked.v1'

export function isValidPin(pin: string): boolean {
  return PIN_PATTERN.test(pin)
}

export function isPinConfigured(): boolean {
  return APP_PIN_HASH.length > 0
}

/** The value stored in localStorage; changes when the configured hash changes. */
export function unlockSignature(): string {
  return `${IS_DEV ? 'dev' : 'prod'}:${APP_PIN_HASH || 'unset'}`
}

export async function sha256Hex(value: string): Promise<string> {
  const bytes = new TextEncoder().encode(value)
  const digest = await crypto.subtle.digest('SHA-256', bytes)
  return Array.from(new Uint8Array(digest))
    .map((byte) => byte.toString(16).padStart(2, '0'))
    .join('')
}

function constantTimeEqual(a: string, b: string): boolean {
  if (a.length !== b.length) return false
  let mismatch = 0
  for (let i = 0; i < a.length; i += 1) {
    mismatch |= a.charCodeAt(i) ^ b.charCodeAt(i)
  }
  return mismatch === 0
}

/**
 * Casual privacy check, not cryptographic access control. The bundle is static
 * and the hash is public, so this only keeps out someone casually tapping around.
 */
export async function verifyPin(pin: string): Promise<boolean> {
  if (!isValidPin(pin)) return false

  if (!APP_PIN_HASH) {
    return IS_DEV && pin === DEV_FALLBACK_PIN
  }

  try {
    const enteredHash = await sha256Hex(pin)
    return constantTimeEqual(enteredHash, APP_PIN_HASH)
  } catch {
    return false
  }
}

export function readUnlockedState(): boolean {
  try {
    return localStorage.getItem(UNLOCK_STORAGE_KEY) === unlockSignature()
  } catch {
    return false
  }
}

export function persistUnlockedState(): void {
  try {
    localStorage.setItem(UNLOCK_STORAGE_KEY, unlockSignature())
  } catch {
    // Storage is a convenience; failure just means the PIN is asked again.
  }
}

export function clearUnlockedState(): void {
  try {
    localStorage.removeItem(UNLOCK_STORAGE_KEY)
  } catch {
    // Ignore.
  }
}
