// What a creator may pick as a Market's cover (common/util/cover-emoji),
// apart from the guess, so pages that only show covers don't carry the list.

/** The emoji a creator can pick from, in the Create form and the Manage menu. */
export const COVER_EMOJI_CHOICES = [
  '🎄',
  '🦃',
  '🍽️',
  '👶',
  '🎂',
  '🎉',
  '🏈',
  '🏀',
  '⚾',
  '⚽',
  '🏆',
  '🗳️',
  '🌨️',
  '☀️',
  '✈️',
  '🚗',
  '🏠',
  '🔨',
  '🐶',
  '🎲',
  '💍',
  '🎓',
  '💼',
  '📈',
] as const

const CHOICES = new Set<string>(COVER_EMOJI_CHOICES)

/** A pick is one of the choices: what the Create form and the Manage menu offer. */
export function isCoverEmoji(value: string) {
  return CHOICES.has(value)
}
