// @vitest-environment happy-dom

import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, expect, test, vi } from 'vitest'

import type { Answer } from 'common/answer'
import type { Bet } from 'common/bet'
import type { Contract } from 'common/contract'
import { ContractCommentInput } from './comment-input'

const sent = vi.hoisted(() => [] as unknown[])

const alice = { id: 'alice', username: 'alice', name: 'Alice', avatarUrl: '' }
vi.mock('web/hooks/use-user', () => ({
  useUser: () => ({ id: 'me', username: 'me', name: 'Me', avatarUrl: '' }),
  usePrivateUser: () => undefined,
  isBlocked: () => false,
}))
vi.mock('web/hooks/use-users', () => ({
  useDisplayUserById: () => alice,
  useDisplayUserByIdOrAnswer: () => alice,
}))
vi.mock('web/hooks/use-admin', () => ({ useAdminOrMod: () => false }))
vi.mock('web/hooks/use-answers', () => ({ useAnswer: () => ({ answer: undefined }) }))
vi.mock('web/lib/service/analytics', () => ({ track: async () => {} }))
vi.mock('web/lib/icons/comment-curve.svg', () => ({ default: () => null }))
vi.mock('web/lib/api/api', () => ({
  APIError: class extends Error {},
  api: async (path: string, props: unknown) => {
    // Only the comments posted: avatars read the club's badges too.
    if (path !== 'club-badges') sent.push(props)
    return { id: 'c9' }
  },
}))

const contract = {
  id: 'm1',
  slug: 'rain',
  creatorId: 'bob',
  outcomeType: 'BINARY',
  mechanism: 'cpmm-1',
} as Contract
const bet = {
  id: 'b1',
  contractId: 'm1',
  userId: 'alice',
  amount: 10,
  outcome: 'YES',
} as Bet
const answer = {
  id: 'a1',
  contractId: 'm1',
  userId: 'alice',
  text: 'Next Tuesday',
  createdTime: Date.now(),
  index: 0,
} as Answer

let roots: Root[] = []
afterEach(() => {
  act(() => roots.forEach((root) => root.unmount()))
  roots = []
  document.body.replaceChildren()
  sent.length = 0
  localStorage.clear()
})

async function open(reply: { replyTo?: Answer | Bet; parentCommentId?: string }) {
  const host = document.createElement('div')
  document.body.append(host)
  const root = createRoot(host)
  roots.push(root)
  const props = {
    playContract: contract,
    autoFocus: false,
    trackingLocation: 'test',
    commentTypes: ['comment' as const],
    clearReply: () => {},
    ...reply,
  }
  await act(async () => root.render(<ContractCommentInput {...props} />))
  const textarea = host.querySelector('textarea')!
  const describedBy = textarea.getAttribute('aria-describedby')
  const description = describedBy ? document.getElementById(describedBy) : null
  return { host, textarea, description }
}

async function post(host: HTMLElement, textarea: HTMLTextAreaElement, text: string) {
  await act(async () => {
    const setValue = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')!.set!
    setValue.call(textarea, text)
    textarea.dispatchEvent(new Event('input', { bubbles: true }))
  })
  await act(async () => {
    host.querySelector<HTMLButtonElement>('button[aria-label="Post comment"]')!.click()
  })
}

test('a reply to a bet is described by the bet, not by its close button', async () => {
  const { host, textarea, description } = await open({ replyTo: bet })
  expect(textarea.getAttribute('aria-label')).toBe('Comment')
  expect(description?.textContent).toContain('bought')
  expect(description?.textContent).toContain('alice')
  expect(description?.querySelector('[aria-label^="Stop replying"]')).toBeNull()
  expect(host.querySelector('button[aria-label="Stop replying to this bet"]')).not.toBeNull()

  await post(host, textarea, 'Bold call')
  expect(sent).toMatchObject([{ contractId: 'm1', content: 'Bold call', replyToBetId: 'b1' }])
})

test('a reply to an answer is described by the answer, not by its close button', async () => {
  const { host, textarea, description } = await open({ replyTo: answer })
  expect(textarea.getAttribute('aria-label')).toBe('Comment')
  expect(description?.textContent).toContain('Next Tuesday')
  expect(description?.querySelector('[aria-label^="Stop replying"]')).toBeNull()
  expect(host.querySelector('button[aria-label="Stop replying to this answer"]')).not.toBeNull()

  await post(host, textarea, 'Seems early')
  expect(sent).toMatchObject([{ contractId: 'm1', content: 'Seems early', replyToAnswerId: 'a1' }])
})

test('a reply to a comment has no description', async () => {
  const { host, textarea } = await open({ parentCommentId: 'c1' })
  expect(textarea.hasAttribute('aria-describedby')).toBe(false)
  await post(host, textarea, 'Same here')
  expect(sent).toMatchObject([{ contractId: 'm1', content: 'Same here', replyToCommentId: 'c1' }])
})
