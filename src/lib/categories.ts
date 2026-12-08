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
    color: '#ad466c',
    soft: '#fdeaf1',
    icon: 'heart',
    blurb: 'The days we keep',
  },
  trip: {
    label: 'Trip',
    plural: 'Trips',
    color: '#3668b0',
    soft: '#e9f2fe',
    icon: 'plane',
    blurb: 'Places we wandered',
  },
  wishlist: {
    label: 'Bucket List',
    plural: 'Bucket List',
    color: '#7154ad',
    soft: '#f2ecfc',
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
