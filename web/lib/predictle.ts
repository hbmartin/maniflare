// Keep correctly guessed cards in their original slots. Both the drag sensor
// and the buttons reorder the same subsequence of unlocked cards.
export function movePuzzleCard<T>(
  cards: T[],
  unlocked: number[],
  from: number,
  to: number
) {
  const start = unlocked.indexOf(from)
  const end = unlocked.indexOf(to)
  if (start < 0 || end < 0 || start === end) return cards
  const movable = unlocked.map((index) => cards[index])
  const [moved] = movable.splice(start, 1)
  movable.splice(end, 0, moved)
  const next = [...cards]
  unlocked.forEach((index, i) => {
    next[index] = movable[i]
  })
  return next
}
