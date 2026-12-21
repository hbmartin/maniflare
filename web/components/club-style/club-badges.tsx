import { useSyncExternalStore } from 'react'

import { badgesFor, type ClubBadge, type ClubBadges } from 'common/club-badges'
import { formatMoneyChange } from 'common/util/format'
import { api } from 'web/lib/api/api'
import { pageClock } from 'web/lib/util/page-clock'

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
// When the day the last read counted ends. Times here are the page clock's,
// so a correction to the computer's clock can't put it off.
let dayEndsAt = Infinity
let triedAt = 0
let failures = 0
let reading = false
// Only the newest read lands, so an older answer can't replace a newer one.
let generation = 0
const listeners = new Set<() => void>()

const notify = () => {
  for (const l of listeners) l()
}

// Runs `run` once, `set` ms from now, in place of its last time. It waits
// only while avatars are shown: `pause` as the last one goes, and `start`,
// for what's left of the wait, as the first one is shown again.
function alarm(run: () => void) {
  let at = Infinity
  let timer: ReturnType<typeof setTimeout> | undefined
  const pause = () => clearTimeout(timer)
  const start = () => {
    pause()
    if (at === Infinity || !listeners.size) return
    timer = setTimeout(
      () => {
        // A timer can run a moment early by this clock.
        if (pageClock() < at) return start()
        at = Infinity
        run()
      },
      Math.max(0, at - pageClock())
    )
  }
  const set = (ms: number) => {
    at = pageClock() + ms
    start()
  }
  return { set, start, pause }
}

const retryAlarm = alarm(() => read())
// Only an answer moves these two, never a read's start or failure. The day's
// birthdays come off (see shownBadges) as it ends.
const dayEndAlarm = alarm(notify)
// The next day's are read a moment later, unless a read is out by then. Its
// retries start over, however the day's last ones went.
const newDayAlarm = alarm(() => {
  failures = 0
  if (!reading) read()
})
const alarms = [retryAlarm, dayEndAlarm, newDayAlarm]

function retry(ms: number) {
  if (++failures <= RETRIES) retryAlarm.set(ms)
}

function read() {
  const mine = ++generation
  reading = true
  // In place of a retry waiting: its answer decides whether there's another.
  retryAlarm.set(Infinity)
  const sent = (triedAt = pageClock())
  api('club-badges', {}).then(
    (next) => {
      if (mine !== generation) return
      reading = false
      // Kept only if it's the answer expected, not an error page's.
      if (!Array.isArray(next?.birthdays)) return retry(RETRY_MS)
      const landed = pageClock()
      const left = typeof next.dayEndsIn === 'number' ? next.dayEndsIn : Infinity
      // Counted so near the day's end that it may have ended on the way:
      // perhaps yesterday's birthdays. Read again rather than show them.
      if (left <= landed - sent) return retry(DAY_SLACK_MS)
      badges = next
      readAt = landed
      // The latest the day can end: the server counted before it answered.
      dayEndsAt = landed + left
      failures = 0
      dayEndAlarm.set(left)
      newDayAlarm.set(left + DAY_SLACK_MS)
      notify()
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
  const now = pageClock()
  const stale = !readAt || now - readAt > STALE_MS || now >= dayEndsAt
  // After a failed read (tried since the last one landed), wait a little.
  const failed = triedAt > readAt
  if (stale && (!failed || now - triedAt >= RETRY_MS)) read()
}

const onVisibility = () => {
  if (document.hidden) return
  // A day that ended while the tab slept: its birthdays come off now.
  if (pageClock() >= dayEndsAt) notify()
  readIfStale()
}

function subscribe(listener: () => void) {
  const first = !listeners.size
  listeners.add(listener)
  if (first) {
    document.addEventListener('visibilitychange', onVisibility)
    for (const a of alarms) a.start()
  }
  readIfStale()
  return () => {
    listeners.delete(listener)
    if (listeners.size) return
    document.removeEventListener('visibilitychange', onVisibility)
    for (const a of alarms) a.pause()
  }
}

// What avatars show: the last read, less its birthdays once their day has
// ended. The same object while neither changes, for useSyncExternalStore.
let shown: { of?: ClubBadges; ended: boolean; badges?: ClubBadges } = { ended: false }
function shownBadges() {
  const ended = pageClock() >= dayEndsAt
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
