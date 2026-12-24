import { describe, it, expect } from 'vitest'

import { createMarketProps } from './market-types'

describe('createMarketProps poll Never override', () => {
  const poll = {
    question: 'Who was the player of the match?',
    outcomeType: 'POLL',
    answers: ['Player A', 'Player B'],
    liquidityTier: 100,
  }

  it.each([undefined, 'game'])('accepts explicit Never with parent %s', (parent) => {
    const parsed = createMarketProps.parse({
      ...poll,
      linkedToContractId: parent,
      neverCloses: true,
    })
    expect(parsed.neverCloses).toBe(true)
    expect(parsed.closeTime).toBeUndefined()
  })

  it.each(['BINARY', 'STONK', 'BOUNTIED_QUESTION'])(
    'rejects a Never override for %s instead of bypassing its normal timing rules',
    (outcomeType) => {
      const result = createMarketProps.safeParse({
        ...poll,
        outcomeType,
        totalBounty: 100,
        linkedToContractId: 'game',
        neverCloses: true,
      })
      expect(result.success).toBe(false)
      if (!result.success)
        expect(result.error.issues).toEqual(
          expect.arrayContaining([expect.objectContaining({ path: ['neverCloses'] })])
        )
    }
  )

  it.each(['number', 'date'])('rejects a conflicting explicit %s deadline with Never', (format) => {
    const timestamp = Date.now() + 86_400_000
    const result = createMarketProps.safeParse({
      ...poll,
      neverCloses: true,
      closeTime: format === 'date' ? new Date(timestamp) : timestamp,
    })
    expect(result.success).toBe(false)
    if (!result.success)
      expect(result.error.issues).toEqual(
        expect.arrayContaining([expect.objectContaining({ path: ['closeTime'] })])
      )
  })

  it('keeps omitted and false flags compatible with inherited and explicit deadlines', () => {
    for (const outcomeType of ['POLL', 'BINARY']) {
      for (const neverCloses of [undefined, false]) {
        const base = {
          ...poll,
          outcomeType,
          neverCloses,
          linkedToContractId: 'game',
        }
        expect(createMarketProps.parse(base).closeTime).toBeUndefined()
        const closeTime = Date.now() + 86_400_000
        expect(createMarketProps.parse({ ...base, closeTime }).closeTime).toBe(closeTime)
      }
    }
  })
})

describe('createMarketProps rules', () => {
  const base = { question: 'Will it rain?', outcomeType: 'BINARY', liquidityTier: 100 }

  it('takes plain text', () => {
    expect(createMarketProps.parse({ ...base, description: ' Rain counts.\n' }).description).toBe(
      'Rain counts.'
    )
  })

  it('refuses rich text, in any of its old fields', () => {
    const doc = { type: 'doc', content: [] }
    for (const props of [
      { description: doc },
      { descriptionJson: JSON.stringify(doc) },
      { descriptionHtml: '<p>Hi</p>' },
      { descriptionMarkdown: '**Hi**' },
    ])
      expect(createMarketProps.safeParse({ ...base, ...props }).success).toBe(false)
  })
})

describe('createMarketProps cover image', () => {
  const base = { question: 'Will it rain?', outcomeType: 'BINARY', liquidityTier: 100 }
  const path = '/media/user-images/u1/a1b2c3.png'
  const parses = (coverImageUrl: unknown) =>
    createMarketProps.safeParse({ ...base, coverImageUrl }).success

  it('takes the path an image upload gave', () => {
    expect(createMarketProps.parse({ ...base, coverImageUrl: path }).coverImageUrl).toBe(path)
    expect(createMarketProps.parse(base).coverImageUrl).toBeUndefined()
  })

  it('refuses a link, another site’s image, and an upload that isn’t an image', () => {
    for (const url of [
      'http://localhost:8787' + path,
      'https://elsewhere.example/banner.jpg',
      '//elsewhere.example' + path,
      path + '?size=large',
      '/media/user-images/u1/rules.pdf',
      '/media/market-banners/m/a1b2c3.png',
      '',
      null,
    ])
      expect(parses(url), String(url)).toBe(false)
  })
})

// A list's copy of a market's answers writes each answer within one SQL
// statement, so an answer's own fields are capped at creation, as when an
// answer is added or edited.
describe('createMarketProps answers', () => {
  const multi = {
    question: 'Which of these?',
    outcomeType: 'MULTIPLE_CHOICE',
    answers: ['A', 'B'],
    liquidityTier: 100,
  }
  const parses = (props: Record<string, unknown>) =>
    createMarketProps.safeParse({ ...multi, ...props }).success

  it('takes an answer, short text and image URL of their longest', () => {
    expect(
      parses({
        answers: ['A', 'x'.repeat(240)],
        answerShortTexts: ['A', 'x'.repeat(240)],
        answerImageUrls: ['/media/a', `https://example.com/${'x'.repeat(1_980)}`],
      })
    ).toBe(true)
  })

  it.each([
    ['an answer', { answers: ['A', 'x'.repeat(241)] }],
    ['a short text', { answerShortTexts: ['A', 'x'.repeat(241)] }],
    ['an image URL', { answerImageUrls: ['/media/a', 'x'.repeat(2_001)] }],
    ['a poll option', { outcomeType: 'POLL', answers: ['A', 'x'.repeat(241)] }],
    [
      'a range',
      {
        outcomeType: 'MULTI_NUMERIC',
        answers: ['A', 'x'.repeat(241)],
        midpoints: [1, 2],
        shouldAnswersSumToOne: true,
        unit: '',
      },
    ],
  ])('refuses %s past its limit', (_name, props) => {
    expect(parses(props)).toBe(false)
  })
})
