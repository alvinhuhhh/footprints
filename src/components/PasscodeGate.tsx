import { useEffect, useRef, useState, type FormEvent, type ReactNode } from 'react'
import { IS_DEV } from '../lib/config'
import {
  checkSession,
  UNAUTHORIZED_EVENT,
  unlock,
} from '../lib/api'
import { PIN_LENGTH, isValidPin } from '../lib/pin'
import { Icon } from './icons'

interface PasscodeGateProps {
  children: ReactNode
}

type GatePhase = 'checking' | 'locked' | 'unlocked'

export function PasscodeGate({ children }: PasscodeGateProps) {
  const [phase, setPhase] = useState<GatePhase>('checking')
  const [pin, setPin] = useState('')
  const [error, setError] = useState('')
  const [checking, setChecking] = useState(false)
  const [attemptKey, setAttemptKey] = useState(0)
  const inputRef = useRef<HTMLInputElement>(null)

  useEffect(() => {
    let cancelled = false

    void checkSession().then((unlocked) => {
      if (!cancelled) setPhase(unlocked ? 'unlocked' : 'locked')
    })

    function onUnauthorized() {
      setPhase('locked')
      setPin('')
      setError('You have been away for a while. Enter the PIN to open the map again.')
    }

    window.addEventListener(UNAUTHORIZED_EVENT, onUnauthorized)
    return () => {
      cancelled = true
      window.removeEventListener(UNAUTHORIZED_EVENT, onUnauthorized)
    }
  }, [])

  useEffect(() => {
    if (phase !== 'locked') return undefined
    const timer = window.setTimeout(() => inputRef.current?.focus(), 350)
    return () => window.clearTimeout(timer)
  }, [phase])

  async function attempt(value: string) {
    if (!isValidPin(value) || checking) return
    setChecking(true)
    setError('')

    const result = await unlock(value)

    if (result.ok) {
      setPhase('unlocked')
      setChecking(false)
      return
    }

    setError(result.message)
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

  if (phase === 'unlocked') return <>{children}</>

  if (phase === 'checking') {
    return (
      <main className="gate">
        <div className="gate__grain" aria-hidden="true" />
        <div className="gate__rings" aria-hidden="true">
          <span />
          <span />
          <span />
        </div>

        <section className="gate__card" aria-labelledby="gate-checking-title">
          <div className="gate__mark" aria-hidden="true">
            <Icon name="footprints" size={26} />
          </div>

          <p className="eyebrow">A private little atlas</p>
          <h1 id="gate-checking-title" className="gate__title">
            Footprints
          </h1>
          <p className="gate__subtitle">
            <span className="spinner" aria-hidden="true" /> Opening your little atlas…
          </p>
        </section>
      </main>
    )
  }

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
                {IS_DEV
                  ? 'Local preview PIN: 0000.'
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
