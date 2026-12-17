import assert from 'node:assert/strict'
import { renderToStaticMarkup } from 'react-dom/server'
import { test } from 'vitest'

import { CostSection } from './cost-section'

const props = {
  balance: 1000,
  liquidityTier: 100,
  setLiquidityTier: () => {},
  numAnswers: undefined,
}
const text = (html: string) =>
  html
    .replace(/<[^>]+>/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()

test('reads "Liquidity Ṁ100 · more liquidity means steadier chances"', () => {
  const html = renderToStaticMarkup(<CostSection {...props} outcomeType="BINARY" />)
  assert.match(text(html), /Liquidity .*Ṁ100 .*· more liquidity means steadier chances/)
  assert.match(html, /<label for="market-funding">Liquidity<\/label>/)
  assert.match(html, /aria-describedby="liquidity-hint cost-summary"/)
})

test('uses Liquidity alone, none of the words it replaced', () => {
  for (const outcomeType of ['BINARY', 'MULTIPLE_CHOICE', 'POLL'] as const) {
    const words = text(renderToStaticMarkup(<CostSection {...props} outcomeType={outcomeType} />))
    assert.doesNotMatch(words, /\b(ante|starting funds|subsid\w*|pool|standard)\b/i, words)
  }
})

test('marks the amounts over the Balance, and a poll shows its cost', () => {
  const html = renderToStaticMarkup(<CostSection {...props} balance={150} outcomeType="BINARY" />)
  assert.match(html, /Ṁ1,000 · Over balance/)
  const poll = text(renderToStaticMarkup(<CostSection {...props} outcomeType="POLL" />))
  assert.match(poll, /^Poll cost Ṁ\d/)
  assert.doesNotMatch(poll, /steadier chances/)
})
