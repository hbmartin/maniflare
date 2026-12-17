import assert from 'node:assert/strict'
import { renderToStaticMarkup } from 'react-dom/server'
import { afterEach, test } from 'vitest'

import { HistoryPoint } from 'common/chart'
import { setInstanceTimezoneSource } from 'common/instance-timezone'
import { DateContext } from 'web/lib/member-timezone'
import { ProbabilityHistory } from './probability-history'

const opened = Date.parse('2027-01-01T07:59:00Z')
const first = { x: opened, y: 0.28 }
const last = { x: opened + 60000, y: 0.61 }

afterEach(() => setInstanceTimezoneSource(() => undefined))

function render(points: HistoryPoint[], totalBets: number, isResolved = false) {
  setInstanceTimezoneSource(() => 'America/Los_Angeles')
  const dates = {
    timeZone: 'America/Los_Angeles',
    renderedAt: Date.parse('2027-02-01T00:00:00Z'),
    chosen: false,
    chooseTimezone: () => {},
  }
  return renderToStaticMarkup(
    <DateContext.Provider value={dates}>
      <ProbabilityHistory
        name="Yes"
        points={points}
        totalBets={totalBets}
        isResolved={isResolved}
      />
    </DateContext.Provider>
  )
}

test('opening data is visible without user interaction or a fictional later point', () => {
  const html = render([first], 0)
  assert.match(html, /<svg role="img"/)
  assert.match(html, /Starting chance 28%/)
  assert.match(html, /No bets yet/)
  assert.match(html, /Dec 31, 2026/)
  assert.equal(html.match(/<time /g)?.length, 1)
  assert.doesNotMatch(html, /NaN|Infinity/)
})

test('the first trade is visible and labeled with actual pre-resolution history', () => {
  for (const resolved of [true, false]) {
    const html = render([first, last], 1, resolved)
    assert.match(html, /<svg role="img"/)
    assert.match(html, /28% to 61%/)
    assert.match(html, /Jan 1/)
    assert.match(html, /<td>28%<\/td><td>28%<\/td><td>61%<\/td><td>61%<\/td>/)
    assert.equal(html.includes('Before resolution'), resolved)
  }
})

test('coincident observations stay finite and an absent history has no made-up chart', () => {
  const simultaneous = render([first, { ...last, x: opened }], 1)
  assert.match(simultaneous, /28% to 61%/)
  assert.doesNotMatch(simultaneous, /NaN|Infinity/)
  assert.equal(simultaneous.match(/<time /g)?.length, 1)
  const sameMinute = render([first, { ...last, x: opened + 1000 }], 1)
  assert.equal(sameMinute.match(/<time /g)?.length, 1)
  const empty = render([], 0)
  assert.match(empty, /No chance history available/)
  assert.doesNotMatch(empty, /<svg|50%/)
})
