import assert from 'node:assert/strict'
import { test } from 'vitest'

import type { SearchParams } from 'web/components/search/search-filters'
import {
  activeView,
  chosenSort,
  clearFilters,
  hasStatusFilter,
  sortOptions,
  startingSort,
  viewChange,
} from './market-views'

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

test('a sort other than the tab’s own is one the Member chose, and goes back to it', () => {
  assert.equal(chosenSort(search()), undefined)
  assert.equal(chosenSort(search({ s: 'most-popular' })), 'Most traders')
  assert.deepEqual(startingSort(search({ s: 'most-popular' })), { s: 'newest' })
  // Each tab starts from its own sort.
  assert.equal(chosenSort(search({ f: 'closing-week', s: 'close-date' })), undefined)
  assert.equal(chosenSort(search({ f: 'closing-week', s: 'newest' })), 'Newest')
  assert.deepEqual(startingSort(search({ f: 'resolved', s: 'newest' })), { s: 'resolve-date' })
  // A status no tab sets starts from Newest.
  assert.equal(chosenSort(search({ f: 'closed', s: 'last-updated' })), 'Recent activity')
  // Following, and the directories, have no sort to choose.
  assert.equal(chosenSort(search({ t: 'Following', f: 'all', s: 'most-popular' })), undefined)
  assert.equal(chosenSort(search({ t: 'Topics', s: 'most-popular' })), undefined)
  assert.equal(chosenSort(search({ t: 'Users', s: 'most-popular' })), undefined)
  // Questions still offers the sort.
  assert.equal(chosenSort(search({ t: 'Questions', s: 'most-popular' })), 'Most traders')
  assert.equal(chosenSort(search({ t: 'Questions' })), undefined)
  assert.deepEqual(startingSort(search({ t: 'Questions', s: 'most-popular' })), { s: 'newest' })
})
