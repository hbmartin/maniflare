import assert from 'node:assert/strict'
import { test } from 'vitest'

import type { SearchParams } from 'web/components/search/search-filters'
import { activeView, clearFilters, hasStatusFilter, sortOptions, viewChange } from './market-views'

const search = (changes: Partial<SearchParams> = {}): SearchParams => ({
  q: '',
  s: 'newest',
  f: 'open',
  ct: 'ALL',
  t: undefined,
  tf: '',
  gids: '',
  li: '',
  hb: '0',
  ...changes,
})

test('a tab is its status filter, whatever the sort', () => {
  assert.equal(activeView(search()), 'Open')
  assert.equal(activeView(search({ f: 'closing-week', s: 'most-popular' })), 'Closing soon')
  assert.equal(activeView(search({ f: 'resolved' })), 'Resolved')
  assert.equal(activeView(search({ t: 'Following', f: 'all' })), 'Following')
  assert.equal(activeView(search({ f: 'closed' })), undefined)
  assert.equal(activeView(search({ t: 'Topics' })), undefined)
})

test('each tab starts from its own sort, and Following clears the filters', () => {
  assert.deepEqual(viewChange('Closing soon'), { t: undefined, f: 'closing-week', s: 'close-date' })
  assert.deepEqual(viewChange('Resolved'), { t: undefined, f: 'resolved', s: 'resolve-date' })
  assert.deepEqual(viewChange('Open'), { t: undefined, f: 'open', s: 'newest' })
  assert.deepEqual(viewChange('Following'), {
    ct: 'ALL',
    hb: '0',
    tf: '',
    gids: '',
    li: '',
    t: 'Following',
    f: 'all',
    s: 'newest',
  })
})

test('clearing filters keeps the tab, and a status no tab sets goes back to Open', () => {
  assert.deepEqual(clearFilters(search({ f: 'resolved', tf: 'sports' })), {
    ct: 'ALL',
    hb: '0',
    tf: '',
    gids: '',
    li: '',
  })
  assert.equal(clearFilters(search({ f: 'closed' })).f, 'open')
  assert.equal(hasStatusFilter(search({ f: 'closed' })), true)
  assert.equal(hasStatusFilter(search({ f: 'closing-week' })), false)
  assert.equal(hasStatusFilter(search({ t: 'Following', f: 'all' })), false)
})

test('the sort control names Newest first and keeps an address’s other sort', () => {
  const open = sortOptions(search())
  assert.deepEqual(open[0], { value: 'newest', label: 'Newest' })
  assert.equal(
    open.some((o) => o.value === 'resolve-date'),
    false
  )
  assert.equal(
    sortOptions(search({ f: 'resolved' })).some((o) => o.value === 'resolve-date'),
    true
  )
  assert.deepEqual(sortOptions(search({ s: 'score' })).at(-1), { value: 'score', label: 'Best' })
})
