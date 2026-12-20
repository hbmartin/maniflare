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

const MAX_COVER_EMOJI_LENGTH = 16

/** A pick is one or two emoji, nothing else. */
export function isCoverEmoji(value: string) {
  return (
    value.length > 0 &&
    value.length <= MAX_COVER_EMOJI_LENGTH &&
    /^(?:\p{Extended_Pictographic}|\p{Emoji_Component}|\u200d|\ufe0f)+$/u.test(value)
  )
}
