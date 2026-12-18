// @vitest-environment happy-dom

import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, expect, test, vi } from 'vitest'

import { applyContractBroadcast } from 'client-common/hooks/use-contract-updates'
import type { Answer } from 'common/answer'
import { alreadyResolvedAnswerError, withWholeResolution } from 'common/api/answer-resolution'
import { APIError } from 'common/api/utils'
import type { MultiContract } from 'common/contract'
import { IndependentAnswersResolvePanel } from './answer-resolve-panel'

// Each resolve request, and the reply or refusal the test lets through. A
// reply says the answer's resolution revision is 1, its first resolution, as
// the answer factory below has it, unless the test gives another.
const requests = vi.hoisted(
  () =>
    [] as {
      answerId: string
      probabilityInt?: number
      reply: (resolutionRevision?: number) => void
      fail: (e: unknown) => void
    }[]
)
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
  api: (_path: string, props: { answerId: string; probabilityInt?: number }) =>
    new Promise((resolve, reject) =>
      requests.push({
        answerId: props.answerId,
        probabilityInt: props.probabilityInt,
        reply: (resolutionRevision = 1) => resolve({ message: 'success', resolutionRevision }),
        fail: reject,
      })
    ),
}))

// An answer, resolved to YES at revision 1 or as given when `resolved` says
// so, and open at revision 0 otherwise, as the answers table has it.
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
    resolutionRevision: 0,
    ...(resolved && { resolution: 'YES', resolutionRevision: 1, ...resolved }),
  }) as Answer

// An answer open again at a revision, unresolved after it was resolved
const reopened = (resolutionRevision: number): Partial<Answer> => ({
  resolution: undefined,
  resolutionRevision,
})

const market = (resolved: string[] | Record<string, Partial<Answer>> = []) =>
  ({
    id: 'm1',
    slug: 'which',
    creatorId: 'me',
    outcomeType: 'MULTIPLE_CHOICE',
    mechanism: 'cpmm-multi-1',
    shouldAnswersSumToOne: false,
    addAnswersMode: 'DISABLED',
    answers: ['a1', 'a2'].map((id, i) =>
      answer(
        id,
        i,
        Array.isArray(resolved) ? (resolved.includes(id) ? {} : undefined) : resolved[id]
      )
    ),
  }) as unknown as MultiContract

// A market with its answers updated as the server broadcasts the update and
// a page merges it into the market it holds
const broadcastAnswers = (contract: MultiContract, updates: (Partial<Answer> & { id: string })[]) =>
  applyContractBroadcast(contract, {
    type: 'broadcast',
    topic: `contract/${contract.id}/updated-answers`,
    data: { answers: updates.map(withWholeResolution) },
  })

let roots: Root[] = []
afterEach(() => {
  act(() => roots.forEach((root) => root.unmount()))
  roots = []
  document.body.replaceChildren()
  requests.length = 0
  toasts.length = 0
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
function type(input: HTMLInputElement, value: string) {
  const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!
  act(() => {
    setter.call(input, value)
    input.dispatchEvent(new Event('input', { bubbles: true }))
  })
}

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
  // Resolved as picked: neither sent by this batch nor a conflict.
  expect(panel.host.textContent).toContain('Already resolved')
  expect(panel.host.textContent).toContain('processed successfully')
})

// Picks YES on both answers and opens the review.
function pickBoth() {
  const panel = open(market())
  click(button(panel.host, 'YES', 0))
  click(button(panel.host, 'YES', 1))
  return panel
}
const submit = (host: HTMLElement) => {
  click(button(host, 'Review & submit'))
  click(button(host, 'Submit all resolutions'))
}

test('shows the outcome another tab recorded when it differs from the pick', async () => {
  const panel = pickBoth()
  panel.render(market({ a1: { resolution: 'NO' } }))
  submit(panel.host)
  await act(async () => {})
  expect(requests.map((r) => r.answerId)).toEqual(['a2'])

  await act(async () => requests[0].reply())
  const text = panel.host.textContent
  expect(text).toContain('Resolutions complete')
  expect(text).toContain('Resolved NO elsewhere')
  expect(text).toContain('1 answer(s) had already been resolved differently elsewhere')
  expect(text).not.toContain('processed successfully')
  expect(text).not.toContain('Already resolved')
  // The panel was open to show it: no toast.
  expect(toasts).toEqual([])
})

test('goes on with the rest when the server finds an answer already resolved', async () => {
  const panel = pickBoth()
  submit(panel.host)
  expect(requests.map((r) => r.answerId)).toEqual(['a1'])

  // Another tab resolved it between the panel's check and the request.
  const recorded = answer('a1', 0, { resolution: 'NO' })
  await act(async () => requests[0].fail(alreadyResolvedAnswerError(recorded)))
  expect(requests.map((r) => r.answerId)).toEqual(['a1', 'a2'])

  await act(async () => requests[1].reply())
  const text = panel.host.textContent
  expect(text).toContain('Resolved NO elsewhere')
  expect(text).toContain('Completed')
  expect(text).not.toContain('Error')
})

const yesButtons = (host: HTMLElement) =>
  [...host.querySelectorAll('button')].filter((b) => b.textContent?.trim() === 'YES')

test('keeps the pick an answer was sent with when the batch stops short', async () => {
  const panel = pickBoth()
  submit(panel.host)
  await act(async () => requests[0].reply())
  await act(async () => requests[1].fail(new APIError(500, 'boom')))
  expect(panel.host.textContent).toContain('Error resolving answer: boom')

  // Back to the picks before the market shows a1 resolved: a1 was sent YES,
  // so it can't be changed, and a2 can.
  click(button(panel.host, 'Back'))
  expect(yesButtons(panel.host)).toHaveLength(1)
  expect(panel.host.textContent).toContain('Answer a1YESCompleted')
  click(button(panel.host, 'NO'))

  click(button(panel.host, 'Review & submit'))
  expect(panel.host.textContent).toContain('Answer a1YESCompleted')
  expect(panel.host.textContent).toContain('Answer a2NO')
  click(button(panel.host, 'Continue resolving'))
  expect(requests.map((r) => r.answerId)).toEqual(['a1', 'a2', 'a2'])
})

test('sends an answer again once another tab reopens it', async () => {
  const panel = pickBoth()
  submit(panel.host)
  // a1 turns out resolved NO elsewhere, and a2's request fails.
  const recorded = answer('a1', 0, { resolution: 'NO' })
  await act(async () => requests[0].fail(alreadyResolvedAnswerError(recorded)))
  await act(async () => requests[1].fail(new APIError(500, 'boom')))
  panel.render(market({ a1: { resolution: 'NO' } }))
  expect(panel.host.textContent).toContain('Resolved NO elsewhere')

  // Another tab unresolves a1: what the batch found there no longer stands.
  panel.render(market({ a1: reopened(2) }))
  expect(panel.host.textContent).not.toContain('Resolved NO elsewhere')
  click(button(panel.host, 'Submit all resolutions'))
  expect(requests.map((r) => r.answerId)).toEqual(['a1', 'a2', 'a1'])
  await act(async () => requests[2].reply(3))
  await act(async () => requests[3].reply())
  expect(requests.map((r) => r.answerId)).toEqual(['a1', 'a2', 'a1', 'a2'])
  expect(panel.host.textContent).toContain('processed successfully')

  // Nor is the conflict it found toasted on closing.
  panel.close()
  expect(toasts).toEqual([])
})

test('unlocks the pick of an answer reopened elsewhere', async () => {
  const panel = pickBoth()
  submit(panel.host)
  await act(async () => requests[0].reply())
  await act(async () => requests[1].fail(new APIError(500, 'boom')))
  panel.render(market(['a1']))
  // Another tab unresolves a1, which this batch had resolved.
  panel.render(market({ a1: reopened(2) }))
  click(button(panel.host, 'Back'))
  expect(yesButtons(panel.host)).toHaveLength(2)
})

// The market shows a1 resolved by its request, then another tab reopens it,
// all before the response arrives.
test('leaves an answer to reach again when it reopens while its request is out', async () => {
  const panel = pickBoth()
  submit(panel.host)
  panel.render(market(['a1']))
  panel.render(market({ a1: reopened(2) }))
  await act(async () => requests[0].reply())
  await act(async () => requests[1].reply())

  expect(panel.host.textContent).not.toContain('processed successfully')
  click(button(panel.host, 'Continue resolving'))
  expect(requests.map((r) => r.answerId)).toEqual(['a1', 'a2', 'a1'])
})

test('leaves it to reach again when a refusal arrives after it reopened', async () => {
  const panel = pickBoth()
  submit(panel.host)
  panel.render(market({ a1: { resolution: 'NO' } }))
  panel.render(market({ a1: reopened(2) }))
  const recorded = answer('a1', 0, { resolution: 'NO' })
  await act(async () => requests[0].fail(alreadyResolvedAnswerError(recorded)))
  await act(async () => requests[1].reply())

  expect(panel.host.textContent).not.toContain('Resolved NO elsewhere')
  click(button(panel.host, 'Continue resolving'))
  expect(requests.map((r) => r.answerId)).toEqual(['a1', 'a2', 'a1'])
  await act(async () => requests[2].reply(3))
  expect(panel.host.textContent).toContain('processed successfully')
  panel.close()
  expect(toasts).toEqual([])
})

// What the Member confirmed with Continue was to send what was open then.
test('sends on Continue only the answers open as it was pressed', async () => {
  const panel = pickBoth()
  submit(panel.host)
  await act(async () => requests[0].reply())
  await act(async () => requests[1].reply())
  panel.render(market(['a1', 'a2']))
  // Another tab reopens a1, and the Member sends it again.
  panel.render(market({ a1: reopened(2), a2: {} }))
  click(button(panel.host, 'Continue resolving'))
  expect(requests.map((r) => r.answerId)).toEqual(['a1', 'a2', 'a1'])

  // While that request is out, another tab reopens a2, reversing its payout.
  panel.render(market({ a1: reopened(2), a2: reopened(2) }))
  await act(async () => requests[2].reply(3))
  expect(requests.map((r) => r.answerId)).toEqual(['a1', 'a2', 'a1'])
  expect(panel.host.textContent).toContain('Continue resolving')
})

// A YES since undone and replaced with NO reaches the panel late, while the
// request it refuses is out.
test('takes a refusal over an older resolution the market shows', async () => {
  const panel = pickBoth()
  submit(panel.host)
  panel.render(market({ a1: { resolution: 'YES' } }))
  const recorded = answer('a1', 0, { resolution: 'NO', resolutionRevision: 3 })
  await act(async () => requests[0].fail(alreadyResolvedAnswerError(recorded)))
  await act(async () => requests[1].reply())

  const text = panel.host.textContent
  expect(text).toContain('Resolved NO elsewhere')
  expect(text).not.toContain('Already resolved')
  expect(text).toContain('1 answer(s) had already been resolved differently elsewhere')
  panel.close()
  expect(toasts).toEqual(['Answer a1: Resolved NO elsewhere; you picked YES.'])
})

test('takes its own resolution over an older one the market shows late', async () => {
  const panel = pickBoth()
  submit(panel.host)
  await act(async () => requests[0].reply(3))
  await act(async () => requests[1].reply())
  // A NO from elsewhere, undone before this request resolved a1, shown late
  panel.render(market({ a1: { resolution: 'NO' } }))

  expect(panel.host.textContent).not.toContain('Resolved NO elsewhere')
  expect(panel.host.textContent).toContain('processed successfully')
  panel.close()
  expect(toasts).toEqual([])
})

// a1 resolves by this request, reopens and resolves NO elsewhere, all shown
// before the reply to the request arrives.
test('shows what stands for an answer whose reply is out of date', async () => {
  const panel = pickBoth()
  submit(panel.host)
  panel.render(market(['a1']))
  panel.render(market({ a1: reopened(2) }))
  panel.render(market({ a1: { resolution: 'NO', resolutionRevision: 3 } }))
  await act(async () => requests[0].reply())
  await act(async () => requests[1].reply())

  const text = panel.host.textContent
  expect(text).toContain('Resolutions complete')
  expect(text).toContain('Resolved NO elsewhere')
  expect(text).not.toContain('Continue resolving')
  expect(button(panel.host, 'Done')).toBeTruthy()
})

// The market is read again, and the read lands after the update showing a1
// resolved elsewhere since: it shows a1 as it was before.
test('keeps a resolution through a read of the market from before it', async () => {
  const panel = pickBoth()
  panel.render(market({ a1: { resolution: 'NO' } }))
  panel.render(market())
  submit(panel.host)
  await act(async () => {})
  expect(requests.map((r) => r.answerId)).toEqual(['a2'])

  await act(async () => requests[0].reply())
  const text = panel.host.textContent
  expect(text).toContain('Resolutions complete')
  expect(text).toContain('Resolved NO elsewhere')
  panel.render(market({ a1: { resolution: 'NO' } }))
  expect(panel.host.textContent).toContain('Resolutions complete')
})

// As above, with a1's request out: its refusal says what the newer update did.
test('takes a refusal over a read of the market from before it', async () => {
  const panel = pickBoth()
  submit(panel.host)
  panel.render(market({ a1: { resolution: 'NO' } }))
  panel.render(market())
  const recorded = answer('a1', 0, { resolution: 'NO' })
  await act(async () => requests[0].fail(alreadyResolvedAnswerError(recorded)))
  await act(async () => requests[1].reply())

  const text = panel.host.textContent
  expect(text).toContain('Resolutions complete')
  expect(text).toContain('Resolved NO elsewhere')
  expect(text).not.toContain('Continue resolving')
  // A fresh read, showing a1 resolved again, changes nothing.
  panel.render(market({ a1: { resolution: 'NO' } }))
  expect(panel.host.textContent).toContain('Resolutions complete')
  expect(requests.map((r) => r.answerId)).toEqual(['a1', 'a2'])
})

// The market shows a1 YES. The refusal reports NO, since YES was undone, and
// the next the market shows is a1 open, NO undone too.
test('reopens an answer once the market shows a newer resolution undone', async () => {
  const panel = pickBoth()
  submit(panel.host)
  panel.render(market({ a1: { resolution: 'YES' } }))
  const recorded = answer('a1', 0, { resolution: 'NO', resolutionRevision: 3 })
  await act(async () => requests[0].fail(alreadyResolvedAnswerError(recorded)))
  await act(async () => requests[1].reply())
  expect(panel.host.textContent).toContain('Resolved NO elsewhere')

  panel.render(market({ a1: reopened(4), a2: {} }))
  const text = panel.host.textContent
  expect(text).not.toContain('Resolutions complete')
  expect(text).not.toContain('Resolved NO elsewhere')
  click(button(panel.host, 'Continue resolving'))
  expect(requests.map((r) => r.answerId)).toEqual(['a1', 'a2', 'a1'])
})

// Resolved YES elsewhere, undone, and resolved NO by this panel, all in the
// same millisecond: their revisions tell them apart.
test('tells apart resolutions recorded in the same millisecond', async () => {
  const panel = open(market())
  click(button(panel.host, 'NO', 0))
  panel.render(market({ a1: { resolution: 'YES', resolutionTime: 5 } }))
  panel.render(market({ a1: reopened(2) }))
  submit(panel.host)
  await act(async () => requests[0].reply(3))
  expect(panel.host.textContent).toContain('processed successfully')

  panel.render(market({ a1: { resolution: 'NO', resolutionTime: 5, resolutionRevision: 3 } }))
  expect(panel.host.textContent).toContain('processed successfully')
  expect(requests.map((r) => r.answerId)).toEqual(['a1'])
})

// The market still shows a1 YES when the refusal reports it resolved NO
// since, and a2's request fails.
test('shows one resolution for an answer back among the picks', async () => {
  const panel = pickBoth()
  submit(panel.host)
  panel.render(market({ a1: { resolution: 'YES' } }))
  const recorded = answer('a1', 0, { resolution: 'NO', resolutionRevision: 3 })
  await act(async () => requests[0].fail(alreadyResolvedAnswerError(recorded)))
  await act(async () => requests[1].fail(new APIError(500, 'boom')))

  click(button(panel.host, 'Back'))
  const text = panel.host.textContent
  expect(text).toContain('ResolvedNOAnswer a1YESResolved NO elsewhere')
  expect(text).not.toContain('ResolvedYES')
})

// Another tab unresolves a1, then edits its text. The edit read a1 back
// whole, open at the unresolve's revision, and its broadcast arrives first.
test('reopens an answer on an edit broadcast before its unresolve', () => {
  const panel = open(market(['a1']))
  expect(yesButtons(panel.host)).toHaveLength(1)

  const edited = { ...answer('a1', 0), text: 'Answer a1, edited', resolutionRevision: 2 }
  let shown = broadcastAnswers(market(['a1']), [edited])
  panel.render(shown)
  expect(yesButtons(panel.host)).toHaveLength(2)

  // The unresolve's own broadcast, and a read of the market, agree.
  shown = broadcastAnswers(shown, [{ id: 'a1', resolutionRevision: 2 }])
  panel.render(shown)
  panel.render(market({ a1: reopened(2) }))
  expect(yesButtons(panel.host)).toHaveLength(2)
  expect(panel.host.textContent).not.toContain('Resolved')
})

// Another tab edits a1 while it's open, and resolves it; the edit, read
// before the resolution, arrives last. A resolver opened after it still
// finds a1 resolved.
test('keeps a resolution through an edit broadcast from before it', () => {
  const edited = { ...answer('a1', 0), text: 'Answer a1, edited' }
  const shown = broadcastAnswers(market(['a1']), [edited])
  const panel = open(shown)
  expect(yesButtons(panel.host)).toHaveLength(1)
  expect(panel.host.textContent).toContain('ResolvedYESAnswer a1, edited')
})

// Search can show a market's own list of its answers, which may have been
// stored before answers had a revision, until the card reads the market.
test('takes a read of the market over a copy of an answer from before revisions', () => {
  const panel = open(market({ a1: { resolutionRevision: undefined } }))
  expect(yesButtons(panel.host)).toHaveLength(1)

  panel.render(market())
  expect(yesButtons(panel.host)).toHaveLength(2)
  expect(panel.host.textContent).not.toContain('Resolved')
})

test('locks an answer a read of the market shows resolved over an open old copy', () => {
  const panel = open(market({ a1: { resolution: undefined, resolutionRevision: undefined } }))
  expect(yesButtons(panel.host)).toHaveLength(2)

  // Resolved before answers had a revision
  panel.render(market({ a1: { resolutionRevision: 0 } }))
  expect(yesButtons(panel.host)).toHaveLength(1)
  expect(panel.host.textContent).toContain('ResolvedYES')
})

test('reports on closing against the picks submitted, not a later edit', async () => {
  const panel = pickBoth()
  submit(panel.host)
  await act(async () => requests[0].reply())
  await act(async () => requests[1].fail(new APIError(500, 'boom')))
  // Back, and a2 changed to NO, never sent.
  click(button(panel.host, 'Back'))
  click(button(panel.host, 'NO'))
  // Another tab resolves a2 YES, as submitted, which resolves the market.
  panel.render(market({ a1: {}, a2: { resolution: 'YES' } }))
  panel.close()
  expect(toasts).toEqual([])
})

test('drops a conflict once the market shows the answer resolved as picked', async () => {
  const panel = pickBoth()
  submit(panel.host)
  const recorded = answer('a1', 0, { resolution: 'NO' })
  await act(async () => requests[0].fail(alreadyResolvedAnswerError(recorded)))
  panel.render(market({ a1: { resolution: 'NO' } }))
  // Unresolved and resolved YES elsewhere, shown in one update.
  panel.render(market({ a1: { resolution: 'YES', resolutionRevision: 3 } }))
  await act(async () => requests[1].reply())

  expect(panel.host.textContent).not.toContain('Resolved NO elsewhere')
  expect(panel.host.textContent).toContain('Already resolved')
  panel.close()
  expect(toasts).toEqual([])
})

test('compares a partial resolution’s percentage too', async () => {
  const panel = open(market())
  // PARTIAL % starts at the answer's chance, 50%.
  click(button(panel.host, 'PARTIAL %', 0))
  click(button(panel.host, 'PARTIAL %', 1))
  panel.render(
    market({
      a1: { resolution: 'MKT', resolutionProbability: 0.7 },
      a2: { resolution: 'MKT', resolutionProbability: 0.5 },
    })
  )
  submit(panel.host)
  await act(async () => {})

  expect(requests).toHaveLength(0)
  const text = panel.host.textContent
  expect(text).toContain('Resolved 70% elsewhere')
  expect(text).toContain('Already resolved')
})

test('says how a recorded percentage differs, however finely', async () => {
  const panel = open(market())
  click(button(panel.host, 'PARTIAL %', 0))
  panel.render(market({ a1: { resolution: 'MKT', resolutionProbability: 0.5004 } }))
  click(button(panel.host, 'Review & submit'))
  click(button(panel.host, 'Submit all resolutions'))
  await act(async () => {})
  expect(requests).toHaveLength(0)
  expect(panel.host.textContent).toContain('Resolved 50.04% elsewhere')
})

// A legacy value finer than the display reads as the pick, and is one.
test('takes a recorded percentage that reads as the pick as the pick', async () => {
  const panel = open(market())
  click(button(panel.host, 'PARTIAL %', 0))
  click(button(panel.host, 'PARTIAL %', 1))
  panel.render(
    market({
      a1: { resolution: 'MKT', resolutionProbability: 0.500000004 },
      // Reads as 50.000001%, though within a millionth of a percent of 50
      a2: { resolution: 'MKT', resolutionProbability: 0.500000006 },
    })
  )
  submit(panel.host)
  await act(async () => {})
  const text = panel.host.textContent
  expect(text).toContain('Already resolved')
  expect(text).toContain('Resolved 50.000001% elsewhere')
})

test('sends a partial resolution at 0%, or to a tenth of a percent', async () => {
  const panel = open(market())
  click(button(panel.host, 'PARTIAL %', 0))
  click(button(panel.host, 'PARTIAL %', 1))
  const [first, second] = panel.host.querySelectorAll<HTMLInputElement>(
    'input[aria-label^="Resolution percentage"]'
  )
  type(first, '0')
  type(second, '12.5')

  click(button(panel.host, 'Review & submit'))
  expect(panel.host.textContent).toContain('Answer a1MKT 0%')
  expect(panel.host.textContent).toContain('Answer a2MKT 12.5%')
  click(button(panel.host, 'Submit all resolutions'))
  await act(async () => requests[0].reply())
  await act(async () => requests[1].reply())
  expect(requests.map((r) => [r.answerId, r.probabilityInt])).toEqual([
    ['a1', 0],
    ['a2', 12.5],
  ])
  expect(panel.host.textContent).not.toContain('Please set a chance')
  expect(panel.host.textContent).toContain('processed successfully')
})

// Typed key by key, "101" once went out as 10%.
test('holds the review while a percentage typed isn’t one', async () => {
  const panel = open(market())
  click(button(panel.host, 'PARTIAL %', 0))
  const input = panel.host.querySelector<HTMLInputElement>(
    'input[aria-label^="Resolution percentage"]'
  )!
  type(input, '')
  for (const key of '101') type(input, input.value + key)
  expect(input.value).toBe('101')
  expect(button(panel.host, 'Review & submit').disabled).toBe(true)
  expect(panel.host.textContent).toContain('Set a percentage for each partial resolution')

  type(input, '10')
  expect(button(panel.host, 'Review & submit').disabled).toBe(false)
  submit(panel.host)
  await act(async () => requests[0].reply())
  expect(requests.map((r) => [r.answerId, r.probabilityInt])).toEqual([['a1', 10]])
})

test('lets the rest go once an answer with no percentage is resolved elsewhere', async () => {
  const panel = open(market())
  click(button(panel.host, 'PARTIAL %', 0))
  const percentInput = panel.host.querySelector<HTMLInputElement>(
    'input[aria-label="Resolution percentage for Answer a1"]'
  )!
  type(percentInput, '101')
  click(button(panel.host, 'YES', 1))
  expect(button(panel.host, 'Review & submit').disabled).toBe(true)

  // Another tab resolves a1: its row can no longer be edited.
  panel.render(market({ a1: { resolution: 'MKT', resolutionProbability: 0.5 } }))
  expect(button(panel.host, 'Review & submit').disabled).toBe(false)
  submit(panel.host)
  await act(async () => {})
  expect(requests.map((r) => r.answerId)).toEqual(['a2'])

  // a1 had no percentage to compare: what it was resolved to shows, and no
  // conflict, here or on closing.
  await act(async () => requests[0].reply())
  const text = panel.host.textContent
  expect(text).toContain('Resolved 50% elsewhere')
  expect(text).toContain('processed successfully')
  expect(text).not.toContain('differently elsewhere')
  panel.close()
  expect(toasts).toEqual([])
})

test('keeps a percentage typed through a search that hides its answer', () => {
  const panel = open(market())
  click(button(panel.host, 'PARTIAL %', 0))
  const percentInput = () =>
    panel.host.querySelector<HTMLInputElement>(
      'input[aria-label="Resolution percentage for Answer a1"]'
    )
  type(percentInput()!, '')
  for (const key of '101') type(percentInput()!, percentInput()!.value + key)

  const search = panel.host.querySelector<HTMLInputElement>('input[placeholder="Search answers"]')!
  type(search, 'a2')
  expect(percentInput()).toBeNull()
  type(search, '')
  expect(percentInput()!.value).toBe('101')
  expect(percentInput()!.getAttribute('aria-invalid')).toBe('true')
  expect(button(panel.host, 'Review & submit').disabled).toBe(true)
})

test('sends nothing more once closed mid-batch, and toasts a conflict it can’t show', async () => {
  const panel = pickBoth()
  submit(panel.host)
  // a1 turns out resolved NO elsewhere, and the panel closes while a2's
  // request is out, as when the market resolves.
  const recorded = answer('a1', 0, { resolution: 'NO' })
  await act(async () => requests[0].fail(alreadyResolvedAnswerError(recorded)))
  expect(requests.map((r) => r.answerId)).toEqual(['a1', 'a2'])
  panel.close()
  await act(async () => requests[1].reply())

  expect(requests).toHaveLength(2)
  expect(toasts).toEqual(['Answer a1: Resolved NO elsewhere; you picked YES.'])
})

// The market resolving closes the panel, which can be before the request
// that resolved it returns; the batch never reaches the answers after it.
test('toasts a queued pick the final market contradicts, without sending it', async () => {
  const panel = pickBoth()
  submit(panel.host)
  expect(requests.map((r) => r.answerId)).toEqual(['a1'])
  // Another tab resolved a2 NO, and a1's request resolves the market.
  panel.render(market({ a1: {}, a2: { resolution: 'NO' } }))
  panel.close()
  await act(async () => requests[0].reply())

  expect(requests).toHaveLength(1)
  expect(toasts).toEqual(['Answer a2: Resolved NO elsewhere; you picked YES.'])
})

test('toasts a queued pick the final market contradicts after the batch stopped', async () => {
  const panel = pickBoth()
  submit(panel.host)
  await act(async () => requests[0].reply())
  await act(async () => requests[1].fail(new APIError(500, 'boom')))
  // a2 is resolved NO elsewhere, which resolves the market.
  panel.render(market({ a1: {}, a2: { resolution: 'NO' } }))
  panel.close()

  expect(requests).toHaveLength(2)
  expect(toasts).toEqual(['Answer a2: Resolved NO elsewhere; you picked YES.'])
})

test('toasts nothing on closing before a batch was submitted', () => {
  const panel = pickBoth()
  panel.render(market({ a1: { resolution: 'NO' }, a2: { resolution: 'NO' } }))
  panel.close()
  expect(toasts).toEqual([])
})

test('sends no queued answer after the panel closes', async () => {
  const panel = pickBoth()
  submit(panel.host)
  panel.close()
  await act(async () => requests[0].reply())
  expect(requests.map((r) => r.answerId)).toEqual(['a1'])
  expect(toasts).toEqual([])
})
