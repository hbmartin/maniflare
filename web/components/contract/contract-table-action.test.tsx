// @vitest-environment happy-dom

import { act, type ReactNode } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, expect, test, vi } from 'vitest'

import type { Answer } from 'common/answer'
import type { Contract } from 'common/contract'
import { Action } from './contract-table-action'

// Each resolve request, and the reply the test lets through.
const requests = vi.hoisted(() => [] as { answerId: string; reply: () => void }[])
const HOUR_MS = 60 * 60 * 1000
const toasts = vi.hoisted(() => [] as string[])
vi.mock('react-hot-toast', () => ({
  default: { error: (message: string) => toasts.push(message), success: () => {} },
}))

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
vi.mock('web/lib/api/api', async () => ({
  APIError: (await import('common/api/utils')).APIError,
  api: (_path: string, props: { answerId: string }) =>
    new Promise((resolve) =>
      requests.push({
        answerId: props.answerId,
        reply: () => resolve({ message: 'success', resolutionRevision: 1 }),
      })
    ),
}))
// The dialog as its content, mounted while open
vi.mock('web/components/layout/modal', () => ({
  MODAL_CLASS: '',
  Modal: (props: { open: boolean; children: ReactNode }) => (props.open ? props.children : null),
}))
vi.mock('web/components/bet/bet-dialog', () => ({
  BetDialog: () => null,
  MultiBetDialog: () => null,
}))
vi.mock('web/components/poll/poll-panel', () => ({ PollPanel: () => null }))
vi.mock('web/lib/service/analytics', () => ({ track: () => {} }))
vi.mock('web/lib/auth/client', () => ({ goToSignIn: () => {} }))

;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true

const answer = (id: string, index: number, resolved?: Partial<Answer>) =>
  ({
    id,
    index,
    contractId: 'm1',
    userId: 'me',
    text: `Answer ${id}`,
    createdTime: 0,
    prob: 0.5,
    poolYes: 100,
    poolNo: 100,
    subsidyPool: 0,
    ...(resolved && { resolution: 'YES', resolutionRevision: 1, ...resolved }),
  }) as Answer

// A closed independent market of mine, resolved as given.
const market = (resolved: Record<string, Partial<Answer>> = {}, isResolved = false) =>
  ({
    id: 'm1',
    slug: 'which',
    question: 'Which of these?',
    creatorId: 'me',
    outcomeType: 'MULTIPLE_CHOICE',
    mechanism: 'cpmm-multi-1',
    shouldAnswersSumToOne: false,
    addAnswersMode: 'DISABLED',
    closeTime: 1,
    isResolved,
    ...(isResolved && { resolution: 'MKT' }),
    answers: ['a1', 'a2'].map((id, i) => answer(id, i, resolved[id])),
  }) as unknown as Contract

let roots: Root[] = []
afterEach(() => {
  act(() => roots.forEach((root) => root.unmount()))
  roots = []
  document.body.replaceChildren()
  requests.length = 0
  toasts.length = 0
})

const button = (host: HTMLElement, label: string, nth = 0) => {
  const found = [...host.querySelectorAll('button')].filter((b) => b.textContent?.trim() === label)
  if (!found[nth]) throw new Error(`no button "${label}" #${nth}`)
  return found[nth]
}
const click = (element: HTMLElement) => act(() => element.click())

function card() {
  const host = document.createElement('div')
  document.body.append(host)
  const root = createRoot(host)
  roots.push(root)
  const render = (contract: Contract) => act(() => root.render(<Action contract={contract} />))
  return { host, render }
}

// A market card's Resolve: the market resolving closes its dialog, which can
// be before the request that resolved it returns. The update that resolves
// the market also brings its final answers.
test('reports a conflict the final market shows, from a market card', async () => {
  const { host, render } = card()

  render(market())
  click(button(host, 'Resolve'))
  click(button(host, 'YES', 0))
  click(button(host, 'YES', 1))
  click(button(host, 'Review & submit'))
  click(button(host, 'Submit all resolutions'))
  expect(requests.map((r) => r.answerId)).toEqual(['a1'])

  // a1's request resolves the market; another tab had resolved a2 NO.
  render(market({ a1: {}, a2: { resolution: 'NO' } }, true))
  expect(host.textContent).not.toContain('Submit all resolutions')
  await act(async () => requests[0].reply())

  expect(requests).toHaveLength(1)
  expect(toasts).toEqual(['Answer a2: Resolved NO elsewhere; you picked YES.'])
})

// The API lets a market resolve before it closes, so a dialog left open
// could resolve it while it trades.
test('closes a market card’s Resolve once the market reopens to trading', () => {
  const { host, render } = card()
  render(market())
  click(button(host, 'Resolve'))
  expect(button(host, 'Review & submit')).toBeTruthy()

  // Another tab extends the close time.
  render({ ...market(), closeTime: Date.now() + HOUR_MS } as Contract)
  expect(host.textContent).not.toContain('Review & submit')
  expect(host.textContent).not.toContain('Resolve')
})
