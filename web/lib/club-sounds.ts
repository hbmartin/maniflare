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

/** Plays `sound`, and buzzes, if the Member turned them on. */
export function playClubSound(sound: ClubSound) {
  if (!soundsOn()) return
  if (BUZZ[sound].length) navigator.vibrate?.(BUZZ[sound])
  import('./club-synth').then(
    ({ synth }) => synth(sound),
    () => {}
  )
}
