// A Market's cover emoji: the creator's pick, or one guessed from its
// question, so every card has a face before anyone picks.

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

// Checked in order: the first rule whose word appears wins.
const GUESSES: [RegExp, string][] = [
  [/\b(baby|born|due date|pregnan)/i, '👶'],
  [/\b(christmas|xmas|santa)/i, '🎄'],
  [/\b(thanksgiving|turkey)/i, '🦃'],
  [/\b(dinner|lunch|brunch|feast|restaurant)/i, '🍽️'],
  [/\b(birthday|cake)/i, '🎂'],
  [/\b(wedding|engag|propos)/i, '💍'],
  [/\b(snow|blizzard|freez)/i, '🌨️'],
  [/\b(rain|weather|sunny|storm|hot)/i, '☀️'],
  [/\b(flight|plane|airport|fly)/i, '✈️'],
  [/\b(president|election|senate|vote|republican|democrat)/i, '🗳️'],
  [/\b(chargers|eagles|nfl|super bowl|tnf|touchdown|football|playoffs)/i, '🏈'],
  [/\b(nba|basketball|lakers|warriors)/i, '🏀'],
  [/\b(baseball|mlb|dodgers|yankees)/i, '⚾'],
  [/\b(soccer|world cup|premier league)/i, '⚽'],
  [/\b(monopoly|game night|board game|poker|cards)/i, '🎲'],
  [/\b(deck|shed|renovat|build|fix)/i, '🔨'],
  [/\b(house|move|apartment|home)/i, '🏠'],
  [/\b(dog|puppy|cat|pet)/i, '🐶'],
  [/\b(car|drive|road trip)/i, '🚗'],
  [/\b(job|work|promot|boss)/i, '💼'],
  [/\b(school|graduat|exam|college)/i, '🎓'],
  [/\b(stock|market cap|bitcoin|price)/i, '📈'],
  [/\b(win|champion|trophy|beat)/i, '🏆'],
]

/** The creator's pick, else a guess from the question, else a die. */
export function coverEmojiFor(market: { question: string; coverEmoji?: string }) {
  if (market.coverEmoji) return market.coverEmoji
  return GUESSES.find(([pattern]) => pattern.test(market.question))?.[1] ?? '🎲'
}
