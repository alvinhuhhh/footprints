import { formatCoord } from '../lib/format'
import { usePlaceName } from '../lib/places'

interface PlaceNameProps {
  coords: [number, number]
  precision?: number
}

/** Show an OpenStreetMap place name, falling back to coordinates if not found. */
export function PlaceName({ coords, precision = 4 }: PlaceNameProps) {
  const placeName = usePlaceName(coords)
  if (placeName === undefined) {
    return (
      <span className="place-name-pending" aria-label="Looking up place name">
        …
      </span>
    )
  }
  return <>{placeName ?? formatCoord(coords, precision)}</>
}
