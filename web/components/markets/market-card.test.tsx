import assert from 'node:assert/strict'
import type { ReactNode } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { test, vi } from 'vitest'

import type { MarketRowDetails } from 'common/api/market-row'
import type { Contract } from 'common/contract'
import { avatarPastel } from 'web/components/widgets/avatar'
import { DateContext } from 'web/lib/member-timezone'
import { MarketCard, MarketResult, marketCardVariant } from './market-card'

vi.mock('web/hooks/use-users', () => ({
  useDisplayUserById: (id: string | undefined) =>
    id === 'moddy' ? { id, name: 'Moddy', username: 'moddy' } : undefined,
}))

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
    <MarketCard
      market={market()}
      holding
      details={details({
        seen: false,
        comments: 1,
        bettors: [
          { id: 'bob', name: 'Bob', side: 'YES' },
          { id: 'cy', name: 'Cy', side: 'NO' },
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

test('a Member without a photo keeps one colour, as creator, bettor and winner', () => {
  const pastel = avatarPastel('creator-1').split(' ')[0]
  // Another name's colour would show if a face weren't given its Member's id.
  assert.notEqual(avatarPastel('Al').split(' ')[0], pastel)
  const count = (html: string) => html.split(pastel).length - 1
  const theirs = { creatorId: 'creator-1', creatorName: 'Al' }
  const face = { id: 'creator-1', name: 'Al' }
  const open = render(
    <MarketCard
      market={market(theirs)}
      holding={false}
      details={details({ bettors: [{ ...face, side: 'YES' }] })}
    />
  )
  assert.equal(count(open), 2)
  const resolved = render(
    <MarketCard
      market={market({ ...theirs, isResolved: true, resolution: 'YES', resolutionTime: 1 })}
      holding={false}
      details={details({ winner: { ...face, profit: 80 } })}
    />
  )
  assert.equal(count(resolved), 2)
})

test('a market the Member has opened, or one closed, has no dot', () => {
  const seen = render(<MarketCard market={market()} holding={false} details={details()} />)
  assert.doesNotMatch(seen, /data-new-to-you/)
  const closed = render(
    <MarketCard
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
    <MarketCard
      market={market({
        isResolved: true,
        resolution: 'YES',
        resolutionTime: Date.now() - DAY - HOUR,
      })}
      holding
      details={details({
        position: { value: 150, profit: 50, outcome: 'YES' },
        winner: { id: 'bob', name: 'Bob', profit: 80 },
      })}
    />
  )
  assert.match(text(html), /Resolved 1 day ago/)
  assert.match(text(html), /Your result \+Ṁ50/)
  assert.match(text(html), /Biggest winner.*Bob \+Ṁ80/)
  assert.match(text(html), /YES/)
})

test('a resolved row says Called it only for everything back twice over, sales counted', () => {
  const resolved = (position: { value: number; profit: number; invested: number }) =>
    text(
      render(
        <MarketCard
          market={market({ isResolved: true, resolution: 'YES', resolutionTime: Date.now() })}
          holding
          details={details({ position: { ...position, outcome: 'YES' } })}
        />
      )
    )
  assert.match(resolved({ value: 200, profit: 100, invested: 100 }), /Called it/)
  // Ṁ100 in, sold for Ṁ110, and the rest paid nothing.
  assert.doesNotMatch(resolved({ value: 0, profit: 10, invested: 100 }), /Called it/)
  assert.doesNotMatch(resolved({ value: 150, profit: 50, invested: 100 }), /Called it/)
})

test('Hot shows only on a market still open', () => {
  const card = (closeTime: number) =>
    render(<MarketCard market={market({ closeTime })} holding={false} hot />)
  const open = card(Date.now() + DAY)
  assert.match(open, /🔥 Hot/)
  assert.match(text(open), /Most traded today/)
  const closed = card(Date.now() - HOUR)
  assert.doesNotMatch(closed, /🔥 Hot/)
  assert.doesNotMatch(text(closed), /Most traded today/)
})

test('without its details yet, a held row still says so', () => {
  const html = render(<MarketCard market={market()} holding />)
  assert.match(text(html), /You hold shares/)
  assert.doesNotMatch(html, /data-new-to-you/)
})

test('the card has three looks: compact, with position and resolved', () => {
  const open = market()
  const resolved = market({ isResolved: true, resolution: 'NO' })
  assert.equal(marketCardVariant(open, details(), false), 'compact')
  assert.equal(
    marketCardVariant(open, details({ position: { value: 5, profit: 1, outcome: 'YES' } }), false),
    'position'
  )
  assert.equal(marketCardVariant(open, undefined, true), 'position')
  assert.equal(marketCardVariant(resolved, details(), true), 'resolved')
  assert.match(render(<MarketCard market={resolved} holding={false} />), /data-variant="resolved"/)
})

test('the question is the one link, stretched over the card, with buttons beside it', () => {
  const html = render(
    <MarketCard
      market={market()}
      holding={false}
      details={details()}
      actions={<button type="button">Bet</button>}
    />
  )
  const link = html.match(/<a [^>]*>.*?<\/a>/)?.[0] ?? ''
  assert.match(link, /href="\/alice\/will-it-rain"/)
  assert.match(link, /after:absolute after:inset-0/)
  assert.equal(text(link), 'Will it rain?')
  // The button is outside the link, above its stretched area.
  assert.doesNotMatch(link, /<button/)
  assert.match(html, /<\/a>.*class="relative z-10[^"]*"><button type="button">Bet<\/button>/)
})

test('picking a market, the question is a toggle button instead of a link', () => {
  const html = render(<MarketCard market={market()} holding={false} onSelect={() => {}} selected />)
  assert.doesNotMatch(html, /<a /)
  assert.match(html, /<button type="button" aria-pressed="true"/)
  assert.match(html, /bg-primary-100/)
})

test('a resolved NO is stamped in the No colour, at the weight of Yes', () => {
  const no = render(
    <MarketCard market={market({ isResolved: true, resolution: 'NO' })} holding={false} />
  )
  const yes = render(
    <MarketCard market={market({ isResolved: true, resolution: 'YES' })} holding={false} />
  )
  // The stamp's colour comes from its side (club.css); everything else is the same.
  const stamp = (html: string, side: string) =>
    html.match(new RegExp(`class="(club-stamp[^"]*)" data-side="${side}">${side}<`))?.[1]
  assert.ok(stamp(no, 'NO'))
  assert.equal(stamp(no, 'NO'), stamp(yes, 'YES'))
})

test('the compact result line names the Member’s result and the biggest winner', () => {
  const html = render(
    <MarketResult
      market={market({ isResolved: true, resolution: 'CANCEL' })}
      details={details({
        position: { value: 0, profit: 0 },
        winner: { id: 'bob', name: 'Bob', profit: 12 },
      })}
    />
  )
  assert.match(text(html), /Your bets were cancelled/)
  assert.match(text(html), /Biggest winner.*Bob \+Ṁ12/)
  assert.equal(render(<MarketResult market={market()} details={details()} />), '')
})

test.each(['cpmm-multi-1', 'cpmm-multi-2'] as const)(
  'an open %s search result renders while its answer copy is missing or stale',
  (mechanism) => {
    const open = market({ mechanism, outcomeType: 'MULTIPLE_CHOICE', revision: 2 })
    const display = (contract: Contract) =>
      text(render(<MarketCard market={contract} holding={false} />))
    assert.match(display(open), /Choice/)
    assert.match(display({ ...open, answers: [] } as Contract), /Choice/)
    const stale = {
      ...open,
      answersCopyRevision: 1,
      answers: [{ id: 'a', index: 0, text: 'Alpha', poolYes: 100, poolNo: 100, p: 0.5 }],
    } as Contract
    assert.match(display(stale), /Alpha/)
  }
)

test('a weighted or independent result shows its answers, not the kind of market', () => {
  const answers = [
    { id: 'a', text: 'Alpha', index: 0 },
    { id: 'b', text: 'Beta', index: 1 },
    { id: 'c', text: 'Gamma', index: 2 },
  ]
  const weighted = render(
    <MarketCard
      market={market({
        outcomeType: 'MULTIPLE_CHOICE',
        mechanism: 'cpmm-multi-1',
        isResolved: true,
        resolution: 'CHOOSE_MULTIPLE',
        answers,
        resolutions: { a: 50, b: 30, c: 20 },
      } as unknown as Partial<Contract>)}
      holding={false}
    />
  )
  assert.match(text(weighted), /Alpha 50% · Beta 30% · \+1 more/)
  assert.doesNotMatch(text(weighted), /Choice/)
})

test('a market resolved by someone other than its creator names them', () => {
  const resolved = (resolverId: string) =>
    text(
      render(
        <MarketCard
          market={market({
            isResolved: true,
            resolution: 'YES',
            creatorId: 'alice',
            resolverId,
            resolutionTime: Date.now() - HOUR,
          })}
          holding={false}
        />
      )
    )
  assert.match(resolved('moddy'), /Resolved by Moddy \d/)
  assert.doesNotMatch(resolved('alice'), /Resolved by/)
})
