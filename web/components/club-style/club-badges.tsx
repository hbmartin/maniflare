import { useSyncExternalStore } from 'react'

import { badgesFor, type ClubBadge, type ClubBadges } from 'common/club-badges'
import { formatMoneyChange } from 'common/util/format'
import { api } from 'web/lib/api/api'

// The Club's badges, shared by every avatar on the page. The server renders
// avatars without them; they appear once read. While avatars are shown,
// they're read again as the Instance's day ends, as the server counted it
// (a birthday ends; at the week's turn, the crown moves). The day's
// birthdays come off as it ends, even if the next day's read fails. They're
// read again too when the page is shown after that or after ten minutes,
// and after a birthday is saved.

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
// What runs next (a retry, the day's end), and when, on this browser's
// clock. It waits only while avatars are shown: the first one shown again
// sets it going for what's left of its wait.
let due: { at: number; run: () => void } | undefined
let timer: ReturnType<typeof setTimeout> | undefined
const listeners = new Set<() => void>()

const notify = () => {
  for (const l of listeners) l()
}

function arm() {
  clearTimeout(timer)
  timer = undefined
  if (!due || !listeners.size) return
  const { at, run } = due
  timer = setTimeout(
    () => {
      timer = undefined
      due = undefined
      run()
    },
    Math.max(0, at - Date.now())
  )
}

// Runs `run` in `ms`, in place of anything waiting.
function later(ms: number, run: () => void) {
  due = Number.isFinite(ms) ? { at: Date.now() + ms, run } : undefined
  arm()
}

function retry(ms: number) {
  if (++failures <= RETRIES) later(ms, read)
}

function read() {
  const mine = ++generation
  reading = true
  // Its answer decides what runs next.
  due = undefined
  arm()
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
      later(left, dayEnded)
      notify()
    },
    () => {
      if (mine !== generation) return
      reading = false
      retry(RETRY_MS)
    }
  )
}

// The day's birthdays come off (see shownBadges); the next day's are read
// once the server has surely turned.
function dayEnded() {
  notify()
  later(DAY_SLACK_MS, readIfStale)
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
  if (document.hidden) return
  // A day that ended while the tab slept: its birthdays come off now.
  if (Date.now() >= dayEndsAt) notify()
  readIfStale()
}

function subscribe(listener: () => void) {
  const first = !listeners.size
  listeners.add(listener)
  if (first) {
    document.addEventListener('visibilitychange', onVisibility)
    arm()
  }
  readIfStale()
  return () => {
    listeners.delete(listener)
    if (listeners.size) return
    document.removeEventListener('visibilitychange', onVisibility)
    // What was due stays due, for the next avatar shown.
    clearTimeout(timer)
    timer = undefined
  }
}

// What avatars show: the last read, less its birthdays once their day has
// ended. The same object while neither changes, for useSyncExternalStore.
let shown: { of?: ClubBadges; ended: boolean; badges?: ClubBadges } = { ended: false }
function shownBadges() {
  const ended = Date.now() >= dayEndsAt
  if (shown.of !== badges || shown.ended !== ended) {
    const expired = ended && badges?.birthdays.length ? { ...badges, birthdays: [] } : badges
    shown = { of: badges, ended, badges: expired }
  }
  return shown.badges
}

/** Reads the badges again now: after the Member's birthday changed. */
export function refreshClubBadges() {
  read()
}

const NONE = undefined
const useClubBadges = () => useSyncExternalStore(subscribe, shownBadges, () => NONE)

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
