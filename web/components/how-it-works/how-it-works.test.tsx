import assert from 'node:assert/strict'
import { type ReactNode } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { test, vi } from 'vitest'

import { InstanceContext } from 'web/lib/instance'
import HowItWorksPage from 'web/pages/how-it-works'
import { MarketsHeading } from 'web/components/markets/market-controls'
import { HOW_IT_WORKS_SECTIONS, SIMULATOR_ID } from './sections'

vi.mock('web/components/layout/page', () => ({
  Page: ({ children }: { children: ReactNode }) => children,
}))
vi.mock('web/components/SEO', () => ({ SEO: () => null }))
vi.mock('web/hooks/use-api-getter', () => ({ useAPIGetter: () => ({}) }))
vi.mock('web/hooks/use-user', () => ({}))
vi.mock('web/lib/api/api', () => ({}))
vi.mock('web/lib/service/analytics', () => ({}))

const render = () =>
  renderToStaticMarkup(
    <InstanceContext.Provider value={{ name: 'Elm Street', timezone: 'America/Chicago' }}>
      <HowItWorksPage />
    </InstanceContext.Provider>
  )

test('each section has its anchor once, a heading linking to it, and a contents entry', () => {
  const html = render()
  for (const { id, title } of HOW_IT_WORKS_SECTIONS) {
    assert.equal(html.match(new RegExp(`id="${id}"`, 'g'))?.length, 1, id)
    assert.match(html, new RegExp(`<section id="${id}" aria-labelledby="${id}-title"`))
    assert.match(html, new RegExp(`<h2 id="${id}-title"[^>]*><a href="#${id}"[^>]*>${title}</a>`))
    // The contents link and the heading's own link.
    assert.equal(html.match(new RegExp(`href="#${id}"`, 'g'))?.length, 2, id)
  }
  // Sections come in the contents' order.
  const order = HOW_IT_WORKS_SECTIONS.map(({ id }) => html.indexOf(`<section id="${id}"`))
  assert.deepEqual(
    order,
    [...order].sort((a, b) => a - b)
  )
})

test('the simulator keeps its anchor, inside Betting', () => {
  const html = render()
  const simulator = html.indexOf(`id="${SIMULATOR_ID}"`)
  assert.ok(simulator > html.indexOf('<section id="betting"'))
  assert.ok(simulator < html.indexOf('<section id="closing"'))
  assert.match(html, new RegExp(`<a href="#${SIMULATOR_ID}"[^>]*>Bet simulator</a>`))
})

test('the page renders its text and figures with the page, in the glossary’s words', () => {
  const html = render()
  assert.match(html, /Elm Street is a prediction market for its members/)
  assert.match(html, /7 times out of 10/)
  // The betting example, worked out by the simulator.
  assert.match(
    html,
    /at 50%, Ṁ10 on Yes buys <span[^>]*>19.1<\/span> shares and moves the chance to 55%/
  )
  assert.match(html, /they pay Ṁ19, Ṁ9 more than the bet/)
  // Mary's example ends with her betting profit and total gain.
  assert.match(html, /Mary joins with Ṁ1,000 from her invitation/)
  assert.match(html, /Mary won \+Ṁ200 on her bet/)
  assert.match(html, /Her total gain, \+Ṁ250, also counts her friend’s Ṁ50/)
  assert.match(html, /N\/A cancels the market/)
  assert.match(html, /club’s timezone \(America\/Chicago\)/)
  assert.match(html, /up to 1% of what they’re worth/)
  assert.doesNotMatch(html, /NaN|Infinity|undefined/)
  // It leads on to the pages that show a Member's own figures.
  for (const href of ['/club/calibration', '/my-calibration', '/me/bets', '/club/leagues'])
    assert.ok(html.includes(`href="${href}"`), href)
})

test('Reading a chance on Markets leads to the Chance section', () => {
  const html = renderToStaticMarkup(<MarketsHeading title="Markets" directory={false} />)
  assert.match(
    html,
    /href="\/how-it-works#chance"[^>]*>Learn more<span class="sr-only"> about chances<\/span>/
  )
})
