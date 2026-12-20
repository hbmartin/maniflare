import { useSyncExternalStore } from 'react'

import { badgesFor, type ClubBadge, type ClubBadges } from 'common/club-badges'
import { formatMoneyChange } from 'common/util/format'
import { api } from 'web/lib/api/api'

// The Club's badges, read once per page session and shared by every avatar
// on it. The server renders avatars without them; they appear once read.

let badges: ClubBadges | undefined
let requested = false
const listeners = new Set<() => void>()

function subscribe(listener: () => void) {
  listeners.add(listener)
  if (!requested) {
    requested = true
    api('club-badges', {}).then(
      (read) => {
        // Kept only if it's the answer expected, not an error page's.
        if (!Array.isArray(read?.birthdays)) return
        badges = read
        for (const l of listeners) l()
      },
      () => {
        requested = false
      }
    )
  }
  return () => listeners.delete(listener)
}

const NONE = undefined
export const useClubBadges = () =>
  useSyncExternalStore(
    subscribe,
    () => badges,
    () => NONE
  )

const EMOJI: Record<ClubBadge, string> = { birthday: '🎉', crown: '👑', spoon: '🥄' }

function title(badge: ClubBadge, all: ClubBadges) {
  if (badge === 'birthday') return 'Birthday today'
  const holder = badge === 'crown' ? all.crown : all.spoon
  const profit = holder ? ' (' + formatMoneyChange(holder.profit) + ')' : ''
  return badge === 'crown' ? 'Top earner this week' + profit : 'Wooden spoon this week' + profit
}

/**
 * What a Member wears on their avatar: a party hat on their birthday, the
 * crown for the week's top earner, the wooden spoon for its biggest loser.
 * Put it in the avatar's positioned box.
 */
export function AvatarBadge(props: { member: string | undefined }) {
  const all = useClubBadges()
  const worn = badgesFor(all, props.member)
  if (!all || !worn.length) return null
  const badge = worn[0]
  return (
    <span className="avatar-badge" title={title(badge, all)}>
      <span aria-hidden>{EMOJI[badge]}</span>
      <span className="sr-only">{title(badge, all)}</span>
    </span>
  )
}

/** Whether the Member wears a badge, once the badges are read. */
export function useWearsBadge(member: string | undefined) {
  return badgesFor(useClubBadges(), member).length > 0
}
