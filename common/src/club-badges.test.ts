import { describe, expect, it } from 'vitest'

import { badgesFor, isBirthday, weekHolders, type ClubBadges } from './club-badges'

const badges: ClubBadges = {
  crown: { id: 'u1', username: 'Mary', profit: 120 },
  spoon: { id: 'u2', username: 'Frank', profit: -80 },
  birthdays: [{ id: 'u1', username: 'Mary' }],
  dayEndsIn: 3_600_000,
}

describe('the badges a Member wears', () => {
  it('finds a Member by id or by username, the party hat first', () => {
    expect(badgesFor(badges, 'u1')).toEqual(['birthday', 'crown'])
    expect(badgesFor(badges, 'Mary')).toEqual(['birthday', 'crown'])
    expect(badgesFor(badges, 'Frank')).toEqual(['spoon'])
    expect(badgesFor(badges, 'u3')).toEqual([])
  })

  it('is none before the badges are read, or for no Member', () => {
    expect(badgesFor(undefined, 'u1')).toEqual([])
    expect(badgesFor(badges, undefined)).toEqual([])
  })
})

describe('a birthday', () => {
  it('is a month and a day that exist', () => {
    expect(isBirthday('12-19')).toBe(true)
    expect(isBirthday('02-29')).toBe(true)
    expect(isBirthday('02-30')).toBe(false)
    expect(isBirthday('13-01')).toBe(false)
    expect(isBirthday('1-9')).toBe(false)
    expect(isBirthday('')).toBe(false)
  })
})

describe('the week’s crown and spoon', () => {
  const entry = (userId: string, score: number | null) => ({ userId, username: userId, score })

  it('go to the top and bottom of the week’s ranking, unrounded', () => {
    expect(weekHolders([entry('a', 10.4), entry('b', 9.6), entry('c', -3.2)])).toEqual({
      crown: { id: 'a', username: 'a', profit: 10.4 },
      spoon: { id: 'c', username: 'c', profit: -3.2 },
    })
  })

  it('give a lone loser the spoon, and no one the crown', () => {
    expect(weekHolders([entry('a', -5)])).toEqual({
      crown: undefined,
      spoon: { id: 'a', username: 'a', profit: -5 },
    })
  })

  it('skip Members with no figure from the week’s start', () => {
    // Unranked Members come last in the Leaderboard, with no score.
    expect(weekHolders([entry('a', 4), entry('b', 0), entry('old-hand', null)])).toEqual({
      crown: { id: 'a', username: 'a', profit: 4 },
      spoon: undefined,
    })
    expect(weekHolders([])).toEqual({ crown: undefined, spoon: undefined })
  })
})
