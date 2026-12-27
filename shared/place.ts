export interface PlaceSearchResult {
  placeName: string
  lat: number
  lng: number
}

export function normalizePlaceQuery(value: string): string {
  return value.trim().replace(/\s+/g, ' ').toLowerCase()
}
