import { useCallback, useEffect, useRef, useState } from 'react'
import type { CSSProperties, PointerEvent as ReactPointerEvent } from 'react'

interface DragOffset {
  x: number
  y: number
}

interface DragState {
  pointerId: number
  startX: number
  startY: number
  originX: number
  originY: number
  rectLeft: number
  rectTop: number
  rectWidth: number
  rectHeight: number
}

const VIEWPORT_MARGIN = 0

function clamp(value: number, min: number, max: number): number {
  if (max < min) return min
  return Math.min(Math.max(value, min), max)
}

function isInteractiveTarget(target: EventTarget | null): boolean {
  if (!(target instanceof Element)) return false
  return Boolean(
    target.closest('button, a, input, textarea, select, label, [contenteditable="true"]'),
  )
}

/**
 * Drag a floating panel around the viewport using pointer events. The offset is
 * exposed as `--drag-x` / `--drag-y` CSS variables so existing responsive
 * positioning and transforms can compose with it.
 */
export function useDraggable<T extends HTMLElement>() {
  const ref = useRef<T>(null)
  const [offset, setOffset] = useState<DragOffset>({ x: 0, y: 0 })
  const [dragging, setDragging] = useState(false)
  const offsetRef = useRef(offset)
  const dragState = useRef<DragState | null>(null)

  const applyOffset = useCallback((next: DragOffset, syncState: boolean) => {
    offsetRef.current = next
    const element = ref.current
    if (element) {
      element.style.setProperty('--drag-x', `${next.x}px`)
      element.style.setProperty('--drag-y', `${next.y}px`)
    }
    if (syncState) setOffset(next)
  }, [])

  // Keep the panel inside the viewport when it resizes (e.g. mobile URL bar).
  useEffect(() => {
    function handleResize() {
      const element = ref.current
      if (!element) return
      const current = offsetRef.current
      const rect = element.getBoundingClientRect()
      const maxLeft = Math.max(0, window.innerWidth - rect.width)
      const maxTop = Math.max(0, window.innerHeight - rect.height)
      const desiredLeft = clamp(rect.left, VIEWPORT_MARGIN, maxLeft)
      const desiredTop = clamp(rect.top, VIEWPORT_MARGIN, maxTop)
      const next = {
        x: current.x + (desiredLeft - rect.left),
        y: current.y + (desiredTop - rect.top),
      }
      if (next.x !== current.x || next.y !== current.y) applyOffset(next, true)
    }
    window.addEventListener('resize', handleResize)
    return () => window.removeEventListener('resize', handleResize)
  }, [applyOffset])

  const reset = useCallback(() => {
    dragState.current = null
    setDragging(false)
    applyOffset({ x: 0, y: 0 }, true)
  }, [applyOffset])

  const onPointerDown = useCallback(
    (event: ReactPointerEvent<HTMLElement>) => {
      if (event.button !== 0 || (event.pointerType === 'mouse' && event.buttons === 0)) return
      if (isInteractiveTarget(event.target)) return

      const element = ref.current
      if (!element) return

      const rect = element.getBoundingClientRect()
      dragState.current = {
        pointerId: event.pointerId,
        startX: event.clientX,
        startY: event.clientY,
        originX: offsetRef.current.x,
        originY: offsetRef.current.y,
        rectLeft: rect.left,
        rectTop: rect.top,
        rectWidth: rect.width,
        rectHeight: rect.height,
      }
      event.currentTarget.setPointerCapture(event.pointerId)
      setDragging(true)
      event.preventDefault()
    },
    [],
  )

  const onPointerMove = useCallback(
    (event: ReactPointerEvent<HTMLElement>) => {
      const state = dragState.current
      if (!state || state.pointerId !== event.pointerId) return

      const dx = event.clientX - state.startX
      const dy = event.clientY - state.startY
      const maxLeft = window.innerWidth - VIEWPORT_MARGIN - state.rectWidth
      const maxTop = window.innerHeight - VIEWPORT_MARGIN - state.rectHeight
      const fillsWidth = state.rectWidth > window.innerWidth - VIEWPORT_MARGIN * 2
      const fillsHeight = state.rectHeight > window.innerHeight - VIEWPORT_MARGIN * 2
      const targetLeft = fillsWidth
        ? state.rectLeft
        : clamp(state.rectLeft + dx, VIEWPORT_MARGIN, maxLeft)
      const targetTop = fillsHeight
        ? state.rectTop
        : clamp(state.rectTop + dy, VIEWPORT_MARGIN, maxTop)

      applyOffset(
        {
          x: state.originX + (targetLeft - state.rectLeft),
          y: state.originY + (targetTop - state.rectTop),
        },
        false,
      )
    },
    [applyOffset],
  )

  const finishDrag = useCallback((pointerId: number) => {
    const state = dragState.current
    if (!state || state.pointerId !== pointerId) return
    dragState.current = null
    setDragging(false)
    setOffset(offsetRef.current)
  }, [])

  const onPointerUp = useCallback(
    (event: ReactPointerEvent<HTMLElement>) => {
      const state = dragState.current
      if (!state || state.pointerId !== event.pointerId) return
      finishDrag(event.pointerId)
      if (event.currentTarget.hasPointerCapture(event.pointerId)) {
        event.currentTarget.releasePointerCapture(event.pointerId)
      }
    },
    [finishDrag],
  )

  const onPointerCancel = useCallback(
    (event: ReactPointerEvent<HTMLElement>) => {
      finishDrag(event.pointerId)
    },
    [finishDrag],
  )

  const onLostPointerCapture = useCallback(
    (event: ReactPointerEvent<HTMLElement>) => {
      finishDrag(event.pointerId)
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

  const dragStyle: CSSProperties & { '--drag-x': string; '--drag-y': string } = {
    '--drag-x': `${offset.x}px`,
    '--drag-y': `${offset.y}px`,
  }

  return { ref, dragging, dragStyle, dragHandlers, reset }
}
