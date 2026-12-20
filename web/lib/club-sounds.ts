import { safeLocalStorage } from 'web/lib/util/local'

// The Club's sounds and buzzes (Settings → Sounds): off until a Member
// turns them on, in this browser. The synthesizer loads only when one plays.

const KEY = 'club-sounds'

export type ClubSound = 'bet' | 'drumroll' | 'win' | 'lose'

export const soundsOn = () => safeLocalStorage?.getItem(KEY) === 'on'

export function setSoundsOn(on: boolean) {
  if (on) safeLocalStorage?.setItem(KEY, 'on')
  else safeLocalStorage?.removeItem(KEY)
}

// A short buzz to go with each sound, on phones that can.
const BUZZ: Record<ClubSound, number[]> = {
  bet: [14],
  drumroll: [],
  win: [30, 50, 60],
  lose: [80],
}

const NOTHING_TO_STOP = () => {}

/**
 * Plays `sound`, and buzzes, if the Member turned them on. Returns what
 * stops it: what's still to come is silenced, and a sound stopped before
 * the synthesizer has loaded never plays.
 */
export function playClubSound(sound: ClubSound): () => void {
  if (!soundsOn()) return NOTHING_TO_STOP
  if (BUZZ[sound].length) navigator.vibrate?.(BUZZ[sound])
  let stopped = false
  let stop: (() => void) | undefined
  import('./club-synth').then(
    ({ synth }) => {
      if (!stopped) stop = synth(sound)
    },
    () => {}
  )
  return () => {
    stopped = true
    stop?.()
  }
}
