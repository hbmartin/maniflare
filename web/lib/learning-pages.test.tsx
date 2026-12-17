import assert from 'node:assert/strict'
import { type ReactNode } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { test, vi } from 'vitest'

import { instanceDateString } from 'common/instance-timezone'
import CalculatorPage from 'web/pages/how-it-works'
import PredictlePage from 'web/pages/predictle'

const puzzle = vi.hoisted(() => vi.fn())
vi.mock('web/hooks/use-api-getter', () => ({ useAPIGetter: puzzle }))
vi.mock('web/components/layout/page', () => ({
  Page: ({ children }: { children: ReactNode }) => children,
}))
vi.mock('web/components/SEO', () => ({ SEO: () => null }))
vi.mock('web/hooks/use-user', () => ({}))
vi.mock('web/lib/api/api', () => ({}))
vi.mock('web/lib/service/analytics', () => ({}))

test('the simulator renders a valid example and uniquely labeled inputs before hydration', () => {
  const html = renderToStaticMarkup(<CalculatorPage />)
  assert.match(html, /Bet simulator/)
  assert.match(html, /No mana moves/)
  assert.match(html, /50%/)
  assert.match(html, /55%/)
  assert.doesNotMatch(html, /NaN|Infinity|aria-invalid="true"/)
  for (const id of ['amount', 'yes', 'no', 'liquidity', 'weight']) {
    assert.equal(html.match(new RegExp('id="' + id + '"', 'g'))?.length, 1)
    assert.ok(html.includes('for="' + id + '"'))
  }
})

test('Predictle distinguishes an empty day, a request in flight and a service failure', () => {
  puzzle.mockReturnValue({ data: { dateString: instanceDateString(), markets: [] } })
  const empty = renderToStaticMarkup(<PredictlePage />)
  assert.match(empty, /No puzzle today/)
  assert.doesNotMatch(empty, /Retry|Loading/)
  puzzle.mockReturnValue({ loading: true })
  assert.match(renderToStaticMarkup(<PredictlePage />), /Loading today’s puzzle/)
  puzzle.mockReturnValue({ error: new Error('Unavailable') })
  const error = renderToStaticMarkup(<PredictlePage />)
  assert.match(error, /Retry/)
  assert.doesNotMatch(error, /No puzzle today|Loading/)
})
