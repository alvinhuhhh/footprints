import { useCallback, useEffect, useRef, useState } from 'react'
import type { PointerEvent as ReactPointerEvent } from 'react'

interface SwipeSheetOptions {
  onClose: () => void
}

interface SheetDragState {
  pointerId: number
  startY: number
  startHeight: number
  previousHeight: number | null
  lastY: number
  lastTime: number
  lastMoveTime: number
  velocityY: number
}

const MOBILE_QUERY = '(max-width: 899px)'

function isMobileViewport(): boolean {
  return window.matchMedia(MOBILE_QUERY).matches
}

/** Match the dynamic viewport height used by the sheet's CSS `100dvh` cap. */
export function sheetViewportHeight(): number {
  return window.visualViewport?.height ?? window.innerHeight
}

function minSheetHeight(): number {
  return Math.max(200, Math.round(sheetViewportHeight() * 0.34))
}

function isInteractiveTarget(target: EventTarget | null): boolean {
  if (!(target instanceof Element)) return false
  return Boolean(
    target.closest('button, a, input, textarea, select, label, [contenteditable="true"]'),
  )
}

/**
 * Mobile bottom-sheet gesture support: drag the drawer handle/header vertically
 * to resize between a minimum height and fullscreen, or swipe down past the
 * minimum to close it and return to the timeline.
 */
export function useSwipeSheet<T extends HTMLElement>({ onClose }: SwipeSheetOptions) {
  const ref = useRef<T>(null)
  const [dragging, setDragging] = useState(false)
  const [height, setHeight] = useState<number | null>(null)
  const heightRef = useRef<number | null>(null)
  const fullscreenRef = useRef(false)
  const lastCustomHeight = useRef<number | null>(null)
  const dragState = useRef<SheetDragState | null>(null)

  const applyHeight = useCallback((next: number | null, syncState: boolean) => {
    heightRef.current = next
    const element = ref.current
    if (next == null) {
      fullscreenRef.current = false
      if (element) {
        element.style.removeProperty('--sheet-height')
        element.style.removeProperty('--sheet-max-height')
        element.style.removeProperty('--sheet-radius')
      }
    } else {
      const full = next >= sheetViewportHeight() - 1
      fullscreenRef.current = full
      if (element) {
        element.style.setProperty('--sheet-height', `${next}px`)
        element.style.setProperty('--sheet-max-height', '100dvh')
        element.style.setProperty('--sheet-radius', full ? '0px' : '27px 27px 0 0')
      }
    }
    if (syncState) setHeight(next)
  }, [])

  // Keep any user-chosen height inside the viewport, and clear it when the
  // layout switches away from the mobile bottom sheet.
  useEffect(() => {
    function handleResize() {
      const current = heightRef.current
      if (!isMobileViewport()) {
        if (current != null) applyHeight(null, true)
        return
      }
      if (current == null) return
      const max = sheetViewportHeight()
      if (fullscreenRef.current) {
        applyHeight(max, true)
        return
      }
      const min = Math.min(minSheetHeight(), max)
      const clamped = Math.min(Math.max(current, min), max)
      applyHeight(clamped, true)
    }
    window.addEventListener('resize', handleResize)
    window.visualViewport?.addEventListener('resize', handleResize)
    return () => {
      window.removeEventListener('resize', handleResize)
      window.visualViewport?.removeEventListener('resize', handleResize)
    }
  }, [applyHeight])

  const toggleFullscreen = useCallback(() => {
    if (!isMobileViewport()) return
    const element = ref.current
    if (!element) return
    const max = sheetViewportHeight()
    const currentHeight = heightRef.current ?? element.getBoundingClientRect().height
    if (currentHeight >= max - 1) {
      const restore = lastCustomHeight.current
      lastCustomHeight.current = null
      applyHeight(restore, true)
    } else {
      lastCustomHeight.current = heightRef.current
      applyHeight(max, true)
    }
  }, [applyHeight])

  const onPointerDown = useCallback((event: ReactPointerEvent<HTMLElement>) => {
    if (!isMobileViewport()) return
    if (dragState.current || !event.isPrimary) return
    if (event.button !== 0 || (event.pointerType === 'mouse' && event.buttons === 0)) return
    if (isInteractiveTarget(event.target)) return

    const element = ref.current
    if (!element) return

    const rect = element.getBoundingClientRect()
    const now = performance.now()
    dragState.current = {
      pointerId: event.pointerId,
      startY: event.clientY,
      startHeight: rect.height,
      previousHeight: heightRef.current,
      lastY: event.clientY,
      lastTime: now,
      lastMoveTime: now,
      velocityY: 0,
    }
    event.currentTarget.setPointerCapture(event.pointerId)
    setDragging(true)
    event.preventDefault()
  }, [])

  const onPointerMove = useCallback(
    (event: ReactPointerEvent<HTMLElement>) => {
      const state = dragState.current
      if (!state || state.pointerId !== event.pointerId) return

      const now = performance.now()
      const elapsed = now - state.lastTime
      if (elapsed > 0) {
        state.velocityY = (event.clientY - state.lastY) / elapsed
        state.lastY = event.clientY
        state.lastTime = now
      }
      state.lastMoveTime = now

      const dy = event.clientY - state.startY
      const raw = state.startHeight - dy
      applyHeight(Math.min(sheetViewportHeight(), Math.max(72, raw)), false)
    },
    [applyHeight],
  )

  const finishDrag = useCallback(
    (event: ReactPointerEvent<HTMLElement>, cancelled: boolean) => {
      const state = dragState.current
      if (!state || state.pointerId !== event.pointerId) return
      dragState.current = null
      setDragging(false)

      if (cancelled) {
        applyHeight(state.previousHeight, true)
        return
      }

      const now = performance.now()
      const velocityY = now - state.lastMoveTime < 100 ? state.velocityY : 0
      const totalDy = event.clientY - state.startY
      if (Math.abs(totalDy) < 6) {
        applyHeight(state.previousHeight, true)
        return
      }

      const currentHeight = heightRef.current ?? state.startHeight
      const min = minSheetHeight()
      const max = sheetViewportHeight()
      const closeThreshold = Math.min(min, state.startHeight * 0.75)

      if (
        (currentHeight < closeThreshold && totalDy > 40) ||
        (velocityY > 0.75 && totalDy > 90)
      ) {
        onClose()
        return
      }

      if (currentHeight >= max - 16 || (velocityY < -0.75 && currentHeight > max * 0.55)) {
        if (state.previousHeight == null || state.previousHeight < max - 1) {
          lastCustomHeight.current = state.previousHeight
        }
        applyHeight(max, true)
        return
      }

      const floor = Math.min(min, state.startHeight)
      applyHeight(Math.min(max, Math.max(floor, currentHeight)), true)
    },
    [applyHeight, onClose],
  )

  const onPointerUp = useCallback(
    (event: ReactPointerEvent<HTMLElement>) => {
      const state = dragState.current
      if (!state || state.pointerId !== event.pointerId) return
      finishDrag(event, false)
      if (event.currentTarget.hasPointerCapture(event.pointerId)) {
        event.currentTarget.releasePointerCapture(event.pointerId)
      }
    },
    [finishDrag],
  )

  const onPointerCancel = useCallback(
    (event: ReactPointerEvent<HTMLElement>) => {
      finishDrag(event, true)
    },
    [finishDrag],
  )

  const onLostPointerCapture = useCallback(
    (event: ReactPointerEvent<HTMLElement>) => {
      finishDrag(event, true)
    },
    [finishDrag],
  )

  const dragHandlers = {
    onPointerDown,
    onPointerMove,
    onPointerUp,
    onPointerCancel,
    onLostPointerCapture,
  }

  const fullscreen = height !== null && height >= sheetViewportHeight() - 1

  return { ref, dragging, fullscreen, dragHandlers, toggleFullscreen }
}
