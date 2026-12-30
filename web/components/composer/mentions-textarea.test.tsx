// @vitest-environment happy-dom

import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { createPlainTextSerializer } from 'react-mentions-ts-core'
import { afterEach, beforeEach, expect, test, vi } from 'vitest'

import { findMentions, USERNAME_IN_TEXT } from 'common/util/mentions'
import { Modal } from 'web/components/layout/modal'
import { MentionsTextarea } from './mentions-textarea'
import { PlainTextInput, usePlainTextComposer } from './plain-text-composer'

const userApi = vi.hoisted(() => ({
  searchUsers: vi.fn(),
  getDisplayUsers: vi.fn(),
}))
vi.mock('web/hooks/use-user', () => ({ useUser: () => ({ id: 'me', username: 'me' }) }))
vi.mock('web/components/widgets/avatar', () => ({ Avatar: () => null }))
vi.mock('web/lib/api/users', () => userApi)
vi.mock('./gif-modal', () => ({ GIFModal: () => null }))

let roots: Root[] = []
beforeEach(() => {
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'Date'] })
  vi.clearAllMocks()
  userApi.searchUsers.mockResolvedValue([
    { id: 'u1', username: 'alice' },
    { id: 'u2', username: 'alan' },
  ])
  userApi.getDisplayUsers.mockResolvedValue([])
})
afterEach(() => {
  act(() => roots.forEach((root) => root.unmount()))
  roots = []
  document.body.replaceChildren()
  vi.useRealTimers()
})

async function open({
  onSubmit,
  inModal,
  priorityUserIds,
  offerTraders,
}: {
  onSubmit?: () => void
  inModal?: boolean
  priorityUserIds?: string[]
  offerTraders?: boolean
} = {}) {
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
        renderTextarea={(textareaProps) => (
          <MentionsTextarea
            {...textareaProps}
            priorityUserIds={priorityUserIds}
            offerTraders={offerTraders}
          />
        )}
      />
    )
  }
  await act(async () =>
    root.render(
      inModal ? (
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

test('Ctrl+Enter posts, even with a name suggested', async () => {
  const onSubmit = vi.fn()
  const textarea = await open({ onSubmit })
  await type(textarea, 'hi @al')
  expect(options()).toHaveLength(2)
  await press(textarea, 'Enter', { ctrlKey: true })
  expect(onSubmit).toHaveBeenCalledTimes(1)
  expect(textarea.value).toBe('hi @al')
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

test('in a dialog mounted open, the names still show inside its panel', async () => {
  const textarea = await open({ inModal: true })
  await type(textarea, '@al')
  const dialog = document.querySelector('[role="dialog"]')!
  expect(options(dialog)).toEqual(['@alice', '@alan'])
})

test('an empty priorityUserIds list passes no blank id to getDisplayUsers', async () => {
  const textarea = await open({ priorityUserIds: [] })
  await type(textarea, '@al')
  expect(userApi.getDisplayUsers).toHaveBeenCalledWith([])
})

test('@traders suggestion explains it reaches everyone who bet or voted', async () => {
  userApi.searchUsers.mockResolvedValue([])
  const textarea = await open({ offerTraders: true })
  await type(textarea, '@tr')
  expect(options()).toEqual(['@tradersEveryone who bet or voted'])
})

test('the browser still checks spelling', async () => {
  expect((await open()).getAttribute('spellcheck')).toBe('true')
})
