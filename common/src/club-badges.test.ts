import { describe, expect, it } from 'vitest'

import { badgesFor, isBirthday, type ClubBadges } from './club-badges'

const badges: ClubBadges = {
  crown: { id: 'u1', username: 'Mary', profit: 120 },
  spoon: { id: 'u2', username: 'Frank', profit: -80 },
  birthdays: [{ id: 'u1', username: 'Mary' }],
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
