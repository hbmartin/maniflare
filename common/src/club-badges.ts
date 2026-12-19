// The Club's badges of the moment, worn on avatars everywhere: the week's
// top earner wears the crown, its biggest loser the wooden spoon, and a
// Member whose birthday it is wears a party hat.

export type ClubBadgeHolder = { id: string; profit: number }

export type ClubBadges = {
  /** The week's biggest Betting profit, if anyone made one. */
  crown?: ClubBadgeHolder
  /** The week's biggest loss, if anyone lost. */
  spoon?: ClubBadgeHolder
  /** The Members whose birthday it is today, in the Instance timezone. */
  birthdays: string[]
}

export type ClubBadge = 'crown' | 'spoon' | 'birthday'

/** The badges one Member wears. */
export function badgesFor(badges: ClubBadges | undefined, userId: string | undefined) {
  const worn: ClubBadge[] = []
  if (!badges || !userId) return worn
  if (badges.crown?.id === userId) worn.push('crown')
  if (badges.spoon?.id === userId) worn.push('spoon')
  if (badges.birthdays.includes(userId)) worn.push('birthday')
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
