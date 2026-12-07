import { useEffect, useRef, useState, type FormEvent, type ReactNode } from 'react'
import { APP_PIN_HASH, DEV_FALLBACK_PIN, IS_DEV } from '../lib/config'
import {
  PIN_LENGTH,
  isValidPin,
  persistUnlockedState,
  readUnlockedState,
  verifyPin,
} from '../lib/pin'
import { Icon } from './icons'

interface PasscodeGateProps {
  children: ReactNode
}

export function PasscodeGate({ children }: PasscodeGateProps) {
  const [unlocked, setUnlocked] = useState(readUnlockedState)
  const [pin, setPin] = useState('')
  const [error, setError] = useState('')
  const [checking, setChecking] = useState(false)
  const [attemptKey, setAttemptKey] = useState(0)
  const inputRef = useRef<HTMLInputElement>(null)

  useEffect(() => {
    if (!unlocked) {
      const timer = window.setTimeout(() => inputRef.current?.focus(), 350)
      return () => window.clearTimeout(timer)
    }
    return undefined
  }, [unlocked])

  async function attempt(value: string) {
    if (!isValidPin(value) || checking) return
    setChecking(true)
    setError('')

    const ok = await verifyPin(value)

    if (ok) {
      persistUnlockedState()
      setUnlocked(true)
      setChecking(false)
      return
    }

    const message =
      !APP_PIN_HASH && !IS_DEV
        ? 'This build has no PIN configured. Add VITE_APP_PIN_HASH and rebuild.'
        : 'That PIN doesn’t match. Take a breath and try again.'

    setError(message)
    setPin('')
    setAttemptKey((key) => key + 1)
    setChecking(false)
    inputRef.current?.focus()
  }

  function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    void attempt(pin)
  }

  function handleChange(value: string) {
    const digits = value.replace(/\D/g, '').slice(0, PIN_LENGTH)
    setPin(digits)
    if (error) setError('')

    if (digits.length === PIN_LENGTH && !checking) {
      void attempt(digits)
    }
  }

  if (unlocked) return <>{children}</>

  return (
    <main className="gate">
      <div className="gate__grain" aria-hidden="true" />
      <div className="gate__rings" aria-hidden="true">
        <span />
        <span />
        <span />
      </div>

      <section className="gate__card" aria-labelledby="gate-title">
        <div className="gate__mark" aria-hidden="true">
          <Icon name="footprints" size={26} />
        </div>

        <p className="eyebrow">A private little atlas</p>
        <h1 id="gate-title" className="gate__title">
          Footprints
        </h1>
        <p className="gate__subtitle">
          Our days, our trips, and everything still ahead of us.
        </p>

        <form className="gate__form" onSubmit={handleSubmit}>
          <label className="sr-only" htmlFor="passcode">
            Four-digit passcode
          </label>

          <div
            className={`pin-boxes ${error ? 'is-shaking' : ''}`}
            key={attemptKey}
            onClick={() => inputRef.current?.focus()}
          >
            {Array.from({ length: PIN_LENGTH }, (_, index) => {
              const filled = index < pin.length
              const active = index === pin.length && !checking
              return (
                <span
                  key={index}
                  className={`pin-box ${filled ? 'is-filled' : ''} ${active ? 'is-active' : ''}`}
                  aria-hidden="true"
                >
                  {filled ? <span className="pin-dot" /> : null}
                  {active ? <span className="pin-caret" /> : null}
                </span>
              )
            })}

            <input
              ref={inputRef}
              id="passcode"
              className="pin-input"
              type="text"
              value={pin}
              onChange={(event) => handleChange(event.target.value)}
              inputMode="numeric"
              pattern="\d{4}"
              maxLength={PIN_LENGTH}
              autoComplete="off"
              autoCorrect="off"
              autoCapitalize="off"
              spellCheck={false}
              enterKeyHint="go"
              aria-invalid={Boolean(error)}
              aria-describedby={error ? 'pin-error' : 'pin-help'}
              disabled={checking}
            />
          </div>

          <div className="gate__feedback" aria-live="polite">
            {error ? (
              <p id="pin-error" className="gate__error">
                <Icon name="alert" size={15} />
                {error}
              </p>
            ) : (
              <p id="pin-help" className="gate__hint">
                {IS_DEV && !APP_PIN_HASH
                  ? `Dev mode is unlocked with ${DEV_FALLBACK_PIN}.`
                  : 'Four digits, just between us.'}
              </p>
            )}
          </div>

          <button
            className="gate__submit"
            type="submit"
            disabled={!isValidPin(pin) || checking}
          >
            {checking ? (
              <>
                <span className="spinner spinner--on-dark" aria-hidden="true" />
                Checking
              </>
            ) : (
              <>
                <Icon name="lock" size={16} />
                Open the map
              </>
            )}
          </button>
        </form>
      </section>

      <p className="gate__footnote">
        <Icon name="heart" size={13} />
        Casual privacy, not secret-agent security.
      </p>
    </main>
  )
}
