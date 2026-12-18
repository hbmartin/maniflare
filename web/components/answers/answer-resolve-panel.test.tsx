// @vitest-environment happy-dom

import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, expect, test, vi } from 'vitest'

import type { Answer } from 'common/answer'
import type { MultiContract } from 'common/contract'
import { IndependentAnswersResolvePanel } from './answer-resolve-panel'

// Each resolve request, and the reply the test lets through.
const requests = vi.hoisted(() => [] as { answerId: string; reply: () => void }[])

const me = { id: 'me', username: 'me', name: 'Me', avatarUrl: '' }
vi.mock('web/hooks/use-user', () => ({
  useUser: () => me,
  usePrivateUser: () => undefined,
  isBlocked: () => false,
}))
vi.mock('web/hooks/use-users', () => ({
  useDisplayUserById: () => me,
  useDisplayUserByIdOrAnswer: () => me,
}))
vi.mock('web/hooks/use-admin', () => ({ useAdmin: () => false, useAdminOrMod: () => false }))
vi.mock('web/lib/api/api', () => ({
  APIError: class extends Error {},
  api: (_path: string, props: { answerId: string }) =>
    new Promise<void>((resolve) => requests.push({ answerId: props.answerId, reply: resolve })),
}))

const answer = (id: string, index: number, resolved = false) =>
  ({
    id,
    index,
    contractId: 'm1',
    userId: 'me',
    text: `Answer ${id}`,
    createdTime: 0,
    prob: 0.5,
    subsidyPool: 0,
    ...(resolved && { resolution: 'YES', resolutionTime: 1 }),
  }) as Answer

const market = (resolved: string[] = []) =>
  ({
    id: 'm1',
    slug: 'which',
    creatorId: 'me',
    outcomeType: 'MULTIPLE_CHOICE',
    mechanism: 'cpmm-multi-1',
    shouldAnswersSumToOne: false,
    addAnswersMode: 'DISABLED',
    answers: ['a1', 'a2'].map((id, i) => answer(id, i, resolved.includes(id))),
  }) as unknown as MultiContract

let roots: Root[] = []
afterEach(() => {
  act(() => roots.forEach((root) => root.unmount()))
  roots = []
  document.body.replaceChildren()
  requests.length = 0
})

function open(contract: MultiContract) {
  const host = document.createElement('div')
  document.body.append(host)
  const root = createRoot(host)
  roots.push(root)
  const render = (c: MultiContract) =>
    act(() => root.render(<IndependentAnswersResolvePanel contract={c} onClose={() => {}} />))
  render(contract)
  const close = () => {
    act(() => root.unmount())
    roots = roots.filter((r) => r !== root)
    host.remove()
  }
  return { host, render, close }
}

const button = (host: HTMLElement, label: string, nth = 0) => {
  const found = [...host.querySelectorAll('button')].filter((b) => b.textContent?.trim() === label)
  if (!found[nth]) throw new Error(`no button "${label}" #${nth}`)
  return found[nth]
}
const click = (element: HTMLElement) => act(() => element.click())

test('starts empty after closing mid-batch, and sends no answer twice', async () => {
  const first = open(market())
  // YES on the first answer, then submit the batch.
  click(button(first.host, 'YES', 0))
  click(button(first.host, 'Review & submit'))
  click(button(first.host, 'Submit all resolutions'))
  expect(requests.map((r) => r.answerId)).toEqual(['a1'])

  // The market resolves, and the panel closes before the request returns.
  first.close()
  await act(async () => requests[0].reply())

  const second = open(market(['a1']))
  expect(second.host.textContent).toContain('0 answers selected for resolution')
  expect(button(second.host, 'Review & submit').disabled).toBe(true)
  expect(requests).toHaveLength(1)
})

test('skips an answer the market shows resolved since it was picked', async () => {
  const panel = open(market())
  click(button(panel.host, 'YES', 0))
  click(button(panel.host, 'YES', 1))
  // Another tab resolves the first answer.
  panel.render(market(['a1']))
  click(button(panel.host, 'Review & submit'))
  click(button(panel.host, 'Submit all resolutions'))
  await act(async () => {})
  expect(requests.map((r) => r.answerId)).toEqual(['a2'])

  await act(async () => requests[0].reply())
  expect(panel.host.textContent).toContain('Resolutions complete')
})
