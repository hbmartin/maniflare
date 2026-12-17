// Division colors - clean, professional design with subtle color accents
// Uses muted colors that work well in both light and dark mode
export const DIVISION_STYLES: {
  [key: number]: {
    bg: string
    border: string
    text: string
    accent: string
  }
} = {
  0: {
    bg: 'bg-ink-100 dark:bg-ink-800',
    border: 'border-ink-200 dark:border-ink-700',
    text: 'text-ink-600 dark:text-ink-400',
    accent: 'bg-ink-400',
  },
  1: {
    // Bronze
    bg: 'bg-amber-50 dark:bg-amber-950/30',
    border: 'border-amber-200 dark:border-amber-800',
    text: 'text-amber-700 dark:text-amber-400',
    accent: 'bg-amber-500',
  },
  2: {
    // Silver
    bg: 'bg-slate-50 dark:bg-slate-900/50',
    border: 'border-slate-300 dark:border-slate-600',
    text: 'text-slate-600 dark:text-slate-300',
    accent: 'bg-slate-400',
  },
  3: {
    // Gold
    bg: 'bg-yellow-50 dark:bg-yellow-950/30',
    border: 'border-yellow-300 dark:border-yellow-700',
    text: 'text-yellow-700 dark:text-yellow-400',
    accent: 'bg-yellow-500',
  },
  4: {
    // Platinum
    bg: 'bg-cyan-50 dark:bg-cyan-950/30',
    border: 'border-cyan-200 dark:border-cyan-800',
    text: 'text-cyan-700 dark:text-cyan-400',
    accent: 'bg-cyan-500',
  },
  5: {
    // Diamond
    bg: 'bg-blue-50 dark:bg-blue-950/30',
    border: 'border-blue-200 dark:border-blue-800',
    text: 'text-blue-700 dark:text-blue-400',
    accent: 'bg-blue-500',
  },
  6: {
    // Masters
    bg: 'bg-rose-50 dark:bg-rose-950/30',
    border: 'border-rose-200 dark:border-rose-800',
    text: 'text-rose-700 dark:text-rose-400',
    accent: 'bg-rose-500',
  },
}

// Helper to get styling for rank zones - subtle, professional indicators
export function getRankZoneStyles(
  rank: number,
  totalUsers: number,
  promotionCount: number,
  doublePromotionCount: number,
  demotionCount: number
): { zone: 'double-promote' | 'promote' | 'stay' | 'demote'; classes: string } {
  if (rank <= doublePromotionCount) {
    return {
      zone: 'double-promote',
      classes: 'bg-teal-50/80 dark:bg-teal-1000/80',
    }
  }
  if (rank <= promotionCount) {
    return {
      zone: 'promote',
      classes: 'bg-teal-50/50 dark:bg-teal-1000/40',
    }
  }
  // Cap demotion so it never overlaps with promotion zone in small cohorts
  const cappedDemotion = Math.max(0, Math.min(demotionCount, totalUsers - promotionCount))
  if (cappedDemotion > 0 && rank > totalUsers - cappedDemotion) {
    return {
      zone: 'demote',
      classes: 'bg-scarlet-50/40 dark:bg-scarlet-1000/40',
    }
  }
  return {
    zone: 'stay',
    classes: '',
  }
}

// A division's dot of colour, beside its name.
export function DivisionDot(props: { division: number }) {
  const style = DIVISION_STYLES[props.division] ?? DIVISION_STYLES[1]
  return <span className={`h-2.5 w-2.5 shrink-0 rounded-full ${style.accent}`} aria-hidden />
}
