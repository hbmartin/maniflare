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
  const [view, update, ready, reset] = useBrowseSearchQueryState(
    { defaultSort: 'newest' },
    true
  )
  return (
    <>
      <button onClick={() => update({ f: 'resolved' })}>
        {ready && JSON.stringify(view)}
      </button>
      {reset && (
        <button id="reset" onClick={reset}>
          Reset Browse
        </button>
      )}
    </>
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
    reset: () => container.querySelector<HTMLButtonElement>('#reset')?.click(),
    view: () => JSON.parse(button.textContent ?? ''),
    close: () => {
      act(() => root.unmount())
      clearPersistentLocalState()
    },
  }
}

test('a filtered link overrides the defaults without writing the URL or local storage', () => {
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
      s: 'newest',
      f: 'closing-month',
      ct: 'ALL',
      tf: '',
      gids: '',
      li: '',
      hb: '0',
    })
    assert.deepEqual(getPersistentLocalState(key), {
      q: 'saved',
      s: 'newest',
      hb: '1',
    })
  } finally {
    page.close()
  }
})

test('bare Browse ignores saved filters and edits keep unrelated parameters', async () => {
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
    assert.equal(page.view().q, '')
    assert.equal(page.view().f, 'all')
    assert.equal(page.view().tf, '')
    assert.equal(page.view().gids, '')
    await act(async () => {
      page.button.click()
      await nextUrl
    })
    const { searchParams, options } = await nextUrl
    assert.deepEqual(searchParams.getAll('extra'), ['a', 'b'])
    assert.equal(searchParams.get('s'), 'newest')
    assert.equal(searchParams.get('f'), 'resolved')
    assert.equal(searchParams.get('ct'), 'ALL')
    assert.equal(searchParams.get('hb'), '0')
    assert.equal(searchParams.has('gids'), false)
    assert.equal(searchParams.has('q'), false)
    assert.equal(options.history, 'replace')
    assert.equal(options.shallow, true)
    assert.equal(options.scroll, false)
  } finally {
    page.close()
  }
})

test('reset clears all Browse parameters and returns to the newest unfiltered view', async () => {
  let update!: (value: UrlUpdateEvent) => void
  const nextUrl = new Promise<UrlUpdateEvent>((resolve) => (update = resolve))
  const page = setup(
    '?q=search&s=score&f=resolved&ct=POLL&t=Questions&tf=topic&gids=group&li=100&hb=1&extra=keep',
    update
  )
  try {
    await act(async () => {
      page.reset()
      await nextUrl
    })
    assert.equal((await nextUrl).searchParams.toString(), 'extra=keep')
    assert.deepEqual(page.view(), {
      q: '',
      s: 'newest',
      f: 'all',
      ct: 'ALL',
      tf: '',
      gids: '',
      li: '',
      hb: '0',
    })
  } finally {
    page.close()
  }
})
