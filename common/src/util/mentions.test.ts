import { describe, expect, it } from 'vitest'

import { addedMentions, findMentions, mentionedUsernames } from './mentions'

const names = (text: string) => findMentions(text).map((mention) => mention.username)

describe('findMentions', () => {
  it('finds a name and where it is', () => {
    expect(findMentions('hi @alice, meet @Bob_2')).toEqual([
      { index: 3, username: 'alice' },
      { index: 16, username: 'Bob_2' },
    ])
  })

  it('finds a name at the start or end, on its own line and beside punctuation', () => {
    expect(names('@alice')).toEqual(['alice'])
    expect(names('one\n@alice\ntwo')).toEqual(['alice'])
    expect(names('ask @alice.')).toEqual(['alice'])
    expect(names("@alice's turn")).toEqual(['alice'])
    expect(names('(@alice) "@bob" “@carol”')).toEqual(['alice', 'bob', 'carol'])
  })

  it('leaves email addresses, paths and doubled signs alone', () => {
    expect(names('bob@example.com')).toEqual([])
    expect(names('https://example.com/@alice')).toEqual([])
    expect(names('@@alice')).toEqual([])
    expect(names('@ alice')).toEqual([])
  })

  it('leaves a name that no Member could have', () => {
    expect(names('@' + 'a'.repeat(25))).toEqual(['a'.repeat(25)])
    expect(names('@' + 'a'.repeat(26))).toEqual([])
    expect(names('@aliceé')).toEqual([])
  })
})

describe('mentionedUsernames', () => {
  it('lists each name once, whatever its case', () => {
    expect(mentionedUsernames('@alice @Alice @bob')).toEqual(['alice', 'bob'])
  })
})

describe('addedMentions', () => {
  it('lists the names only the new text has, whatever their case', () => {
    expect(addedMentions('hi @alice', 'hi @Alice and @bob')).toEqual(['bob'])
    expect(addedMentions('hi alice', 'hi @alice')).toEqual(['alice'])
    expect(addedMentions('hi @alice @bob', 'hi @bob')).toEqual([])
  })
})
