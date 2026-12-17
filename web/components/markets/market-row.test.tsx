import assert from 'node:assert/strict'
import type { ReactNode } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { test } from 'vitest'

import type { MarketRowDetails } from 'common/api/market-row'
import type { Contract } from 'common/contract'
import { DateContext } from 'web/lib/member-timezone'
import { MarketRowView } from './market-row'

const DAY = 86_400_000
const HOUR = 3_600_000

const market = (changes: Partial<Contract> = {}) =>
  ({
    id: 'm1',
    slug: 'will-it-rain',
    creatorUsername: 'alice',
    creatorName: 'Alice',
    question: 'Will it rain?',
    outcomeType: 'BINARY',
    mechanism: 'cpmm-1',
    prob: 0.6,
    p: 0.5,
    pool: { YES: 100, NO: 100 },
    visibility: 'public',
    closeTime: Date.now() + 3 * DAY + HOUR,
    uniqueBettorCount: 2,
    isResolved: false,
    ...changes,
  }) as Contract

const details = (changes: Partial<MarketRowDetails> = {}): MarketRowDetails => ({
  id: 'm1',
  comments: 0,
  seen: true,
  bettors: [],
  ...changes,
})

// As the server renders it: dates as of now, in UTC.
const render = (row: ReactNode) =>
  renderToStaticMarkup(
    <DateContext.Provider
      value={{ timeZone: 'UTC', renderedAt: Date.now(), chosen: true, chooseTimezone: () => {} }}
    >
      {row}
    </DateContext.Provider>
  )

const text = (html: string) => html.replace(/<[^>]+>/g, '').replace(/\s+/g, ' ')

test('an open row gives the deadline, latest bettors, comments and the Position in words', () => {
  const html = render(
    <MarketRowView
      market={market()}
      holding
      details={details({
        seen: false,
        comments: 1,
        bettors: [
          { name: 'Bob', side: 'YES' },
          { name: 'Cy', side: 'NO' },
        ],
        position: { value: 36, profit: 6, outcome: 'YES' },
      })}
    />
  )
  assert.match(html, /data-new-to-you/)
  assert.match(text(html), /New to you: Will it rain\?/)
  assert.match(text(html), /Closes in 3 days/)
  assert.match(text(html), /Latest: Bob \(Yes\), Cy \(No\)\. 2 traders/)
  assert.match(text(html), /1 comment/)
  assert.match(text(html), /You hold Ṁ36 YES · \+Ṁ6/)
  assert.match(html, /ring-teal-600/)
  assert.match(html, /ring-scarlet-600/)
  assert.equal(html.match(/<a /g)?.length, 1)
})

test('a market the Member has opened, or one closed, has no dot', () => {
  const seen = render(<MarketRowView market={market()} holding={false} details={details()} />)
  assert.doesNotMatch(seen, /data-new-to-you/)
  const closed = render(
    <MarketRowView
      market={market({ closeTime: Date.now() - DAY })}
      holding={false}
      details={details({ seen: false })}
    />
  )
  assert.doesNotMatch(closed, /data-new-to-you/)
  assert.match(text(closed), /Closed /)
})

test('a resolved row gives the outcome, the Member’s result and the biggest winner', () => {
  const html = render(
    <MarketRowView
      market={market({
        isResolved: true,
        resolution: 'YES',
        resolutionTime: Date.now() - DAY - HOUR,
      })}
      holding
      details={details({
        position: { value: 150, profit: 50, outcome: 'YES' },
        winner: { name: 'Bob', profit: 80 },
      })}
    />
  )
  assert.match(text(html), /Resolved 1 day ago/)
  assert.match(text(html), /Your result \+Ṁ50/)
  assert.match(text(html), /Biggest winner.*Bob \+Ṁ80/)
  assert.match(text(html), /YES/)
})

test('without its details yet, a held row still says so', () => {
  const html = render(<MarketRowView market={market()} holding />)
  assert.match(text(html), /You hold shares/)
  assert.doesNotMatch(html, /data-new-to-you/)
})
