import type { CSSProperties } from 'react'

/** CSS custom properties consumed by the drawer, timeline, and filter pills. */
export function categoryStyle(color: string, soft: string): CSSProperties {
  return { '--cat-color': color, '--cat-soft': soft } as CSSProperties
}

export function pillStyle(color: string, soft: string): CSSProperties {
  return { '--pill-color': color, '--pill-soft': soft } as CSSProperties
}
