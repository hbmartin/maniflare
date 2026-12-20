import { useSyncExternalStore } from 'react'

import { badgesFor, type ClubBadge, type ClubBadges } from 'common/club-badges'
import { formatMoneyChange } from 'common/util/format'
import { api } from 'web/lib/api/api'

// The Club's badges, shared by every avatar on the page. The server renders
// avatars without them; they appear once read. While avatars are shown,
// they're read again as the Instance's day ends, as the server counted it
// (a birthday ends; at the week's turn, the crown moves). They're read
// again too when the page is shown after that or after ten minutes, and
// after a birthday is saved.

const STALE_MS = 10 * 60_000
// A failed read is tried again this long after while avatars are shown, at
// most RETRIES times in a row; the page shown again tries once more.
const RETRY_MS = 30_000
const RETRIES = 5
// How long after the day ends it's read again: the server has surely turned.
const DAY_SLACK_MS = 1000

let badges: ClubBadges | undefined
let readAt = 0
// When the day the last read counted ends, on this browser's clock.
let dayEndsAt = Infinity
let triedAt = 0
let failures = 0
let reading = false
// Only the newest read lands, so an older answer can't replace a newer one.
let generation = 0
let timer: ReturnType<typeof setTimeout> | undefined
const listeners = new Set<() => void>()

// Runs `run` in `ms`, in place of anything waiting, while avatars are shown.
function later(ms: number, run: () => void) {
  clearTimeout(timer)
  timer = undefined
  if (!listeners.size || !Number.isFinite(ms)) return
  timer = setTimeout(() => {
    timer = undefined
    if (listeners.size) run()
  }, ms)
}

function retry(ms: number) {
  if (++failures <= RETRIES) later(ms, read)
}

function read() {
  const mine = ++generation
  reading = true
  const sent = (triedAt = Date.now())
  api('club-badges', {}).then(
    (next) => {
      if (mine !== generation) return
      reading = false
      // Kept only if it's the answer expected, not an error page's.
      if (!Array.isArray(next?.birthdays)) return retry(RETRY_MS)
      const landed = Date.now()
      const left = typeof next.dayEndsIn === 'number' ? next.dayEndsIn : Infinity
      // Counted so near the day's end that it may have ended on the way:
      // perhaps yesterday's birthdays. Read again rather than show them.
      if (left <= landed - sent) return retry(DAY_SLACK_MS)
      badges = next
      readAt = landed
      // The latest the day can end: the server counted before it answered.
      dayEndsAt = landed + left
      failures = 0
      later(left + DAY_SLACK_MS, readIfStale)
      for (const l of listeners) l()
    },
    () => {
      if (mine !== generation) return
      reading = false
      retry(RETRY_MS)
    }
  )
}

function readIfStale() {
  if (reading) return
  const now = Date.now()
  const stale = !readAt || now - readAt > STALE_MS || now >= dayEndsAt
  // After a failed read (tried since the last one landed), wait a little.
  const failed = triedAt > readAt
  if (stale && (!failed || now - triedAt >= RETRY_MS)) read()
}

const onVisibility = () => {
  if (!document.hidden) readIfStale()
}

function subscribe(listener: () => void) {
  const first = !listeners.size
  listeners.add(listener)
  if (first) {
    document.addEventListener('visibilitychange', onVisibility)
    // Shown again: the read waits for the day's end once more.
    if (readAt) later(dayEndsAt - Date.now() + DAY_SLACK_MS, readIfStale)
  }
  readIfStale()
  return () => {
    listeners.delete(listener)
    if (listeners.size) return
    document.removeEventListener('visibilitychange', onVisibility)
    clearTimeout(timer)
    timer = undefined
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
