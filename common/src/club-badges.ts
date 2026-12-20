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

/** A birthday as stored: MM-DD, a real day of the year. */
export function isBirthday(value: string) {
  const match = /^(\d{2})-(\d{2})$/.exec(value)
  if (!match) return false
  const [month, day] = [Number(match[1]), Number(match[2])]
  const days = [31, 29, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31]
  return month >= 1 && month <= 12 && day >= 1 && day <= days[month - 1]
}
