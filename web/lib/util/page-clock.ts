// Neither browser clock will do alone for a wait of hours. Date.now() moves
// when the computer's clock is corrected. performance.now() doesn't, but
// outside Windows it stops while the computer sleeps:
// https://developer.mozilla.org/en-US/docs/Web/API/Performance/now#ticking_during_sleep

// Date.now() pulling ahead by less than this is rounding, or slow drift.
const JUMP_MS = 1000

const gapNow = () => Date.now() - performance.now()
let gap = gapNow()
let slept = 0

/**
 * Milliseconds passed on this page, from no particular start, counting the
 * computer's sleep. It never goes back. The computer's clock set forward looks
 * the same as a sleep, so that's counted too.
 */
export function pageClock() {
  const jump = gapNow() - gap
  if (Math.abs(jump) > JUMP_MS) {
    gap += jump
    slept += Math.max(0, jump)
  }
  return performance.now() + slept
}
