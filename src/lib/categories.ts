import type { CategoryFilter, MemoryCategory } from '../types'

export interface CategoryMeta {
  label: string
  plural: string
  color: string
  soft: string
  icon: 'heart' | 'plane' | 'star'
  blurb: string
}

export const CATEGORY_META: Record<MemoryCategory, CategoryMeta> = {
  date: {
    label: 'Date',
    plural: 'Dates',
    color: '#c95d75',
    soft: '#fbe9ed',
    icon: 'heart',
    blurb: 'The days we keep',
  },
  trip: {
    label: 'Trip',
    plural: 'Trips',
    color: '#2f7f72',
    soft: '#e3f1ed',
    icon: 'plane',
    blurb: 'Places we wandered',
  },
  wishlist: {
    label: 'Bucket List',
    plural: 'Bucket List',
    color: '#b27a32',
    soft: '#f9efdf',
    icon: 'star',
    blurb: 'Still ahead of us',
  },
}

export const CATEGORY_ORDER: MemoryCategory[] = ['date', 'trip', 'wishlist']

export const FILTERS: { id: CategoryFilter; label: string }[] = [
  { id: 'all', label: 'All' },
  { id: 'date', label: 'Dates' },
  { id: 'trip', label: 'Trips' },
  { id: 'wishlist', label: 'Bucket List' },
]

export function categoryMeta(category: MemoryCategory): CategoryMeta {
  return CATEGORY_META[category] ?? CATEGORY_META.date
}
