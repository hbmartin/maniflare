import 'web/lib/util/test-dom'
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { NuqsTestingAdapter, type UrlUpdateEvent } from 'nuqs/adapters/testing'
import { act } from 'react'
import { createRoot } from 'react-dom/client'

import {
  clearPersistentLocalState,
  getPersistentLocalState,
  setPersistentLocalState,
} from 'web/lib/util/persistent-local'
import { searchLocalKey, useBrowseSearchQueryState } from './search-query-state'

const persistPrefix = 'browse-test'
const key = searchLocalKey(persistPrefix)

function SearchProbe() {
  const [view, update, ready] = useBrowseSearchQueryState(
    { persistPrefix },
    true
  )
  return (
    <button onClick={() => update({ q: '', f: 'all' })}>
      {ready && JSON.stringify(view)}
    </button>
  )
}

function setup(
  searchParams: string,
  onUrlUpdate?: (event: UrlUpdateEvent) => void
) {
  const container = document.createElement('div')
  const root = createRoot(container)
  act(() =>
    root.render(
      <NuqsTestingAdapter
        searchParams={searchParams}
        hasMemory
        onUrlUpdate={onUrlUpdate}
      >
        <SearchProbe />
      </NuqsTestingAdapter>
    )
  )
  const button = container.querySelector('button')!
  return {
    button,
    view: () => JSON.parse(button.textContent ?? ''),
    close: () => {
      act(() => root.unmount())
      clearPersistentLocalState()
    },
  }
}

test('a filtered link replaces the saved Browse view without rewriting the URL', () => {
  setPersistentLocalState(key, { q: 'saved', s: 'newest', hb: '1' })
  const page = setup(
    '?q=100%25+%2B+caf%C3%A9&q=ignored&f=closing-this-month&ct=invalid&t=Topics',
    () => {
      assert.fail('Opening a link must not write the URL')
    }
  )
  try {
    assert.deepEqual(page.view(), {
      q: '100% + café',
      s: 'score',
      f: 'closing-month',
      ct: 'ALL',
      tf: '',
      gids: '',
      li: '',
      hb: '0',
    })
    assert.deepEqual(getPersistentLocalState(key), {
      ...page.view(),
      t: undefined,
    })
  } finally {
    page.close()
  }
})

test('edits serialize the restored view with explicit defaults and keep unrelated values', async () => {
  setPersistentLocalState(key, {
    q: 'saved',
    s: 'newest',
    f: 'open',
    gids: 'a,b',
  })
  let update!: (value: UrlUpdateEvent) => void
  const nextUrl = new Promise<UrlUpdateEvent>((resolve) => (update = resolve))
  const page = setup('?extra=a&extra=b', update)
  try {
    assert.equal(page.view().q, 'saved')
    assert.equal(page.view().f, 'open')
    await act(async () => {
      page.button.click()
      await nextUrl
    })
    const { searchParams, options } = await nextUrl
    assert.deepEqual(searchParams.getAll('extra'), ['a', 'b'])
    assert.equal(searchParams.get('s'), 'newest')
    assert.equal(searchParams.get('f'), 'all')
    assert.equal(searchParams.get('ct'), 'ALL')
    assert.equal(searchParams.get('hb'), '0')
    assert.equal(searchParams.get('gids'), 'a,b')
    assert.equal(searchParams.has('q'), false)
    assert.equal(options.history, 'replace')
    assert.equal(options.shallow, true)
    assert.equal(options.scroll, false)
  } finally {
    page.close()
  }
})
