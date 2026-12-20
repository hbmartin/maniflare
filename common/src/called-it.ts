/**
 * A win that paid back at least double: the Member called it. `value` is
 * what the Position paid (or is worth), `profit` what it made over its cost.
 * Cards stamp it and the resolution reveal says it.
 */
export const calledIt = (position: { value: number; profit: number }) =>
  position.profit > 0 && position.profit >= position.value - position.profit
