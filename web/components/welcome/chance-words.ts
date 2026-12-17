/**
 * A Chance in words, as the welcome page explains it: 70% is "about 7 times
 * out of 10", rounded to the nearest tenth, with words for the ends.
 */
export function timesOutOfTen(prob: number) {
  const times = Math.round(prob * 10)
  if (times <= 0) return 'less than once in 10 times'
  if (times >= 10) return 'nearly every time'
  if (times === 1) return 'about once in 10 times'
  return `about ${times} times out of 10`
}
