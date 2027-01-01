// @vitest-environment happy-dom

import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { createPlainTextSerializer } from 'react-mentions-ts-core'
import { afterEach, beforeEach, expect, test, vi } from 'vitest'

import type { FullUser } from 'common/api/user-types'
import { findMentions, USERNAME_IN_TEXT } from 'common/util/mentions'
import { Modal } from 'web/components/layout/modal'
import { searchUsers } from 'web/lib/api/users'
import { MentionsTextarea } from './mentions-textarea'
import { PlainTextInput, usePlainTextComposer } from './plain-text-composer'

vi.mock('web/hooks/use-user', () => ({ useUser: () => ({ id: 'me', username: 'me' }) }))
vi.mock('web/components/widgets/avatar', () => ({ Avatar: () => null }))
vi.mock('web/lib/api/users', () => ({
  searchUsers: vi.fn(async () => [
    { id: 'u1', username: 'alice' },
    { id: 'u2', username: 'alan' },
  ]),
  getDisplayUsers: async () => [],
}))
vi.mock('./gif-modal', () => ({ GIFModal: () => null }))

let roots: Root[] = []
beforeEach(() => {
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'Date'] })
})
afterEach(() => {
  act(() => roots.forEach((root) => root.unmount()))
  roots = []
  document.body.replaceChildren()
  vi.useRealTimers()
})

async function open({ onSubmit, inDialog }: { onSubmit?: () => void; inDialog?: boolean } = {}) {
  const host = document.createElement('div')
  document.body.append(host)
  const root = createRoot(host)
  roots.push(root)
  function Composer() {
    const composer = usePlainTextComposer({})
    return (
      <PlainTextInput
        composer={composer}
        label="Comment"
        onSubmit={onSubmit}
        renderTextarea={(textareaProps) => <MentionsTextarea {...textareaProps} />}
      />
    )
  }
  await act(async () =>
    root.render(
      inDialog ? (
        <Modal open setOpen={() => {}}>
          <Composer />
        </Modal>
      ) : (
        <Composer />
      )
    )
  )
  return document.querySelector('textarea')!
}

async function type(textarea: HTMLTextAreaElement, text: string) {
  await act(async () => {
    textarea.focus()
    Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')!.set!.call(
      textarea,
      text
    )
    textarea.setSelectionRange(text.length, text.length)
    textarea.dispatchEvent(new Event('input', { bubbles: true }))
  })
  await act(async () => {
    await vi.advanceTimersByTimeAsync(500)
  })
}
const press = (textarea: HTMLTextAreaElement, key: string, init: KeyboardEventInit = {}) =>
  act(async () => {
    textarea.dispatchEvent(
      new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true, ...init })
    )
  })
const options = (within: ParentNode = document) =>
  [...within.querySelectorAll('[role="option"]')].map((option) => option.textContent)

// What the composer highlights is what the server saves and the page links.
test('the library and findMentions agree on what a mention is', () => {
  const serializer = createPlainTextSerializer('@', { idPattern: USERNAME_IN_TEXT })
  for (const text of [
    '@alice',
    'hi @alice, ok',
    '(@bob) "@al" \'@al\' [@al] “@al” «@al»',
    '@alice.com @alice-b @alice’s',
    'a@b.com bob@example.com x/@al @@al -@al',
    `@${'a'.repeat(25)} @${'b'.repeat(26)}`,
    '@aliceé @éa @al@bo',
    'one\n@al\ntwo\t@bo',
    'https://example.com/@al https://example.com/(@al',
  ])
    expect(findMentions(text).map((mention) => [mention.index, mention.username])).toEqual(
      serializer.findAll(text).map((match) => [match.index, match.id])
    )
})

test('Enter picks a suggested name, as plain text and a space', async () => {
  const textarea = await open()
  await type(textarea, 'hi @al')
  expect(options()).toEqual(['@alice', '@alan'])
  await press(textarea, 'Enter')
  expect(textarea.value).toBe('hi @alice ')
  expect(options()).toEqual([])
})

test.each([
  ['Ctrl', { ctrlKey: true }],
  ['⌘', { metaKey: true }],
])('%s+Enter posts, even with a name suggested', async (_, held) => {
  const onSubmit = vi.fn()
  const textarea = await open({ onSubmit })
  await type(textarea, 'hi @al')
  expect(options()).toHaveLength(2)
  await press(textarea, 'Enter', held)
  expect(onSubmit).toHaveBeenCalledTimes(1)
  expect(textarea.value).toBe('hi @al')
})

test('while names load, no list shows, and a screen reader is told', async () => {
  let found = (_: FullUser[]) => {}
  vi.mocked(searchUsers).mockReturnValueOnce(new Promise((resolve) => (found = resolve)))
  const textarea = await open()
  await type(textarea, '@al')
  expect(textarea.getAttribute('aria-expanded')).toBe('false')
  expect(document.body.textContent).toContain('Loading suggestions')
  await act(async () => found([{ id: 'u1', username: 'alice' } as FullUser]))
  expect(options()).toEqual(['@alice'])
  expect(textarea.getAttribute('aria-expanded')).toBe('true')
  expect(document.body.textContent).not.toContain('Loading suggestions')
})

test('Escape closes the names, and only then reaches what is around the composer', async () => {
  const onEscape = vi.fn()
  document.addEventListener('keydown', onEscape)
  try {
    const textarea = await open()
    await type(textarea, 'hi @al')
    await press(textarea, 'Escape')
    expect(options()).toEqual([])
    expect(onEscape).not.toHaveBeenCalled()
    await press(textarea, 'Escape')
    expect(onEscape).toHaveBeenCalledTimes(1)
  } finally {
    document.removeEventListener('keydown', onEscape)
  }
})

test('in a dialog that mounts open, the names show inside it', async () => {
  const textarea = await open({ inDialog: true })
  await type(textarea, '@al')
  expect(options()).toHaveLength(2)
  expect(options(document.querySelector('[role="dialog"]')!)).toHaveLength(2)
})

test('the browser still checks spelling', async () => {
  // Left out, the browser decides, as in any textarea.
  expect((await open()).getAttribute('spellcheck')).not.toBe('false')
})
