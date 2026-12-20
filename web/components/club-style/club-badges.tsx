import { useSyncExternalStore } from 'react'

import { badgesFor, type ClubBadge, type ClubBadges } from 'common/club-badges'
import { instanceTimezone } from 'common/instance-timezone'
import { calendarDay } from 'common/util/dates'
import { formatMoneyChange } from 'common/util/format'
import { api } from 'web/lib/api/api'

// The Club's badges, shared by every avatar on the page. The server renders
// avatars without them; they appear once read. They're read again when the
// page is shown after the Instance's day turned or ten minutes went by (a
// birthday ends, the week's crown moves), and after a birthday is saved.

const STALE_MS = 10 * 60_000
// A failed read is tried again no sooner than this.
const RETRY_MS = 30_000

let badges: ClubBadges | undefined
let readAt = 0
let readDay: string | undefined
let triedAt = 0
let reading = false
// Only the newest read lands, so an older answer can't replace a newer one.
let generation = 0
const listeners = new Set<() => void>()

// The Instance's day, as the badges count it.
const instanceDay = (time: number) => calendarDay(time, instanceTimezone())

function read() {
  const mine = ++generation
  reading = true
  triedAt = Date.now()
  api('club-badges', {}).then(
    (next) => {
      if (mine !== generation) return
      reading = false
      // Kept only if it's the answer expected, not an error page's.
      if (!Array.isArray(next?.birthdays)) return
      badges = next
      readAt = Date.now()
      // The day the server counted: a read across midnight is yesterday's.
      // (A server from before it said so: the day here.)
      readDay = typeof next.day === 'string' ? next.day : instanceDay(readAt)
      for (const l of listeners) l()
    },
    () => {
      if (mine === generation) reading = false
    }
  )
}

function readIfStale() {
  if (reading) return
  const now = Date.now()
  // Days as YYYY-MM-DD sort in order: a server a moment ahead, already on
  // tomorrow, isn't stale.
  const stale = !readAt || now - readAt > STALE_MS || (readDay ?? '') < instanceDay(now)
  // After a failed read (tried since the last one landed), wait a little.
  const failed = triedAt > readAt
  if (stale && (!failed || now - triedAt >= RETRY_MS)) read()
}

const onVisibility = () => {
  if (!document.hidden) readIfStale()
}

function subscribe(listener: () => void) {
  if (!listeners.size) document.addEventListener('visibilitychange', onVisibility)
  listeners.add(listener)
  readIfStale()
  return () => {
    listeners.delete(listener)
    if (!listeners.size) document.removeEventListener('visibilitychange', onVisibility)
  }
}

/** Reads the badges again now: after the Member's birthday changed. */
export function refreshClubBadges() {
  read()
}

const NONE = undefined
const useClubBadges = () =>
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
