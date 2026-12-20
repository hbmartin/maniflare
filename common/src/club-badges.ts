// The Club's badges of the moment, worn on avatars everywhere: the week's
// top earner wears the crown, its biggest loser the wooden spoon, and a
// Member whose birthday it is wears a party hat.

/** A Member, by id and username: avatars know one or the other. */
export type ClubBadgeMember = { id: string; username: string }
export type ClubBadgeHolder = ClubBadgeMember & { profit: number }

export type ClubBadges = {
  /** The week's biggest Betting profit, if anyone made one. */
  crown?: ClubBadgeHolder
  /** The week's biggest loss, if anyone lost. */
  spoon?: ClubBadgeHolder
  /** The Members whose birthday it is today, in the Instance timezone. */
  birthdays: ClubBadgeMember[]
  /**
   * How long the day the server counted has left, in ms, in the Instance
   * timezone: the birthdays (and at the week's turn, the crown) change
   * then. A span, not a time, so the browser's clock needn't agree.
   */
  dayEndsIn: number
}

export type ClubBadge = 'crown' | 'spoon' | 'birthday'

/** The badges one Member wears, found by their id or their username. */
export function badgesFor(badges: ClubBadges | undefined, idOrUsername: string | undefined) {
  const worn: ClubBadge[] = []
  if (!badges || !idOrUsername) return worn
  const is = (m: ClubBadgeMember | undefined) =>
    !!m && (m.id === idOrUsername || m.username === idOrUsername)
  if (badges.birthdays.some(is)) worn.push('birthday')
  if (is(badges.crown)) worn.push('crown')
  if (is(badges.spoon)) worn.push('spoon')
  return worn
}

/**
 * The week's crown and spoon from the Club's ranking over the week, best
 * first: the crown for the top profit, when above zero, the spoon for the
 * lowest, when below. A Member without a score (no history from the week's
 * start) wears neither. Profits are as made, unrounded.
 */
export function weekHolders(
  entries: { userId: string; username: string; score: number | null }[]
): Pick<ClubBadges, 'crown' | 'spoon'> {
  const ranked = entries.flatMap((e) => (e.score === null ? [] : [{ ...e, score: e.score }]))
  const top = ranked[0]
  const bottom = ranked[ranked.length - 1]
  const holder = (e: { userId: string; username: string; score: number }) => ({
    id: e.userId,
    username: e.username,
    profit: e.score,
  })
  return {
    crown: top && top.score > 0 ? holder(top) : undefined,
    spoon: bottom && bottom.score < 0 ? holder(bottom) : undefined,
  }
}

/** A birthday as stored: MM-DD, a real day of the year. */
export function isBirthday(value: string) {
  const match = /^(\d{2})-(\d{2})$/.exec(value)
  if (!match) return false
  const [month, day] = [Number(match[1]), Number(match[2])]
  const days = [31, 29, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31]
  return month >= 1 && month <= 12 && day >= 1 && day <= days[month - 1]
}
