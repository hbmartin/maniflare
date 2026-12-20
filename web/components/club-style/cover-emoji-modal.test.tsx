// @vitest-environment happy-dom

import { act } from 'react'
import { createRoot } from 'react-dom/client'
import { expect, onTestFinished, test, vi } from 'vitest'

import type { Contract } from 'common/contract'
import { CoverEmojiModal } from './cover-emoji-modal'

const saves = vi.hoisted(() => [] as { args: unknown; resolve: () => void }[])
vi.mock('web/lib/api/api', () => ({
  updateMarket: (args: unknown) =>
    new Promise<void>((resolve) => saves.push({ args, resolve: () => resolve() })),
}))

const market = (cover: Partial<Contract>) =>
  ({
    id: 'm',
    question: 'Will the orchard fill twenty crates by Christmas?',
    ...cover,
  }) as Contract

function render(contract: Contract) {
  const closes: boolean[] = []
  const host = document.createElement('div')
  document.body.append(host)
  const root = createRoot(host)
  const show = (c: Contract) =>
    act(() => root.render(<CoverEmojiModal contract={c} setOpen={(o) => closes.push(o)} />))
  show(contract)
  let mounted = true
  const unmount = () => {
    if (!mounted) return
    mounted = false
    act(() => root.unmount())
    host.remove()
  }
  onTestFinished(unmount)
  const dialog = () => document.querySelector<HTMLElement>('[role="dialog"]')!
  const radio = (name: string) =>
    dialog().querySelector<HTMLInputElement>(`input[type="radio"][aria-label="${name}"]`)!
  const save = () =>
    [...dialog().querySelectorAll('button')].find((b) => b.textContent?.includes('Save'))!
  return { show, closes, radio, save, unmount }
}

test('clears a pick that’s the question’s own emoji, back to the title’s', async () => {
  saves.length = 0
  const { radio, save } = render(market({ coverEmoji: '🎄', coverEmojiPicked: true }))
  expect(radio('🎄').checked).toBe(true)
  expect(radio('From the title').checked).toBe(false)
  expect(save().disabled).toBe(true)
  act(() => radio('From the title').click())
  expect(save().disabled).toBe(false)
  await act(async () => save().click())
  expect(saves[0].args).toEqual({ contractId: 'm', coverEmoji: '' })
})

test('picks the question’s own emoji as a pick of its own', async () => {
  saves.length = 0
  const { radio, save } = render(market({ coverEmoji: '🎄' }))
  expect(radio('From the title').checked).toBe(true)
  act(() => radio('🎄').click())
  await act(async () => save().click())
  expect(saves[0].args).toEqual({ contractId: 'm', coverEmoji: '🎄' })
})

test('follows an edit from elsewhere until the Member chooses', () => {
  const { show, radio, save } = render(market({ coverEmoji: '🎄' }))
  show(market({ coverEmoji: '🏆', coverEmojiPicked: true }))
  expect(radio('🏆').checked).toBe(true)
  expect(save().disabled).toBe(true)
})

test('an earlier save landing late leaves a reopened dialog open', async () => {
  saves.length = 0
  const first = render(market({ coverEmoji: '🎄' }))
  act(() => first.radio('🏆').click())
  await act(async () => first.save().click())
  first.unmount()
  const second = render(market({ coverEmoji: '🎄' }))
  act(() => second.radio('🎂').click())
  await act(async () => saves[0].resolve())
  expect(first.closes).toEqual([])
  expect(second.closes).toEqual([])
  expect(second.radio('🎂').checked).toBe(true)
})
