// @vitest-environment happy-dom
import { act } from 'react'
import { createRoot } from 'react-dom/client'
import { afterEach, expect, test, vi } from 'vitest'

import type { Contract } from 'common/contract'
import { type ManageControls, useManageItems } from './manage-menu'

const who = vi.hoisted(() => ({ id: 'creator', admin: false, mod: false }))
vi.mock('web/hooks/use-user', () => ({ useUser: () => ({ id: who.id }) }))
vi.mock('web/hooks/use-admin', () => ({ useAdmin: () => who.admin, useTrusted: () => who.mod }))

afterEach(() => Object.assign(who, { id: 'creator', admin: false, mod: false }))

const market = {
  id: 'm',
  creatorId: 'creator',
  question: 'Will it snow?',
  outcomeType: 'BINARY',
  mechanism: 'cpmm-1',
  visibility: 'public',
  isResolved: false,
  closeTime: Date.now() + 86_400_000,
  description: '',
} as unknown as Contract

const controls: ManageControls = {
  isClosed: false,
  showResolver: false,
  onResolve: () => {},
  onEditQuestion: () => {},
  onEditRules: () => {},
  onEditTopics: () => {},
}

// 'none': a page that doesn't offer Manage.
async function items(manage: ManageControls | 'none' = controls) {
  let result: ReturnType<typeof useManageItems> | undefined
  function Menu() {
    result = useManageItems(market, true, manage === 'none' ? undefined : manage)
    return null
  }
  const root = createRoot(document.createElement('div'))
  await act(async () => root.render(<Menu />))
  act(() => root.unmount())
  return result!
}

const names = (result: ReturnType<typeof useManageItems>) => result.items.map((i) => i.name)

test('the creator manages their market, Resolve early while it’s open', async () => {
  const result = await items()
  expect(result.canManage).toBe(true)
  expect(names(result)).toEqual([
    'Edit question',
    'Close date',
    'Rules',
    'Image',
    'Cover emoji',
    'Topics',
    'Add liquidity',
    'Duplicate',
    'Resolve early',
  ])
  expect(result.items.some((i) => i.modAction || i.adminAction)).toBe(false)

  // Closed, Resolve is the banner's; with the resolver open, it's already there.
  expect(names(await items({ ...controls, isClosed: true }))).not.toContain('Resolve early')
  expect(names(await items({ ...controls, showResolver: true }))).not.toContain('Resolve early')
})

test('a Mod manages others’ markets as a Mod action, without the image', async () => {
  Object.assign(who, { id: 'mod', mod: true })
  const result = await items()
  expect(names(result)).not.toContain('Image')
  const marked = result.items.filter((i) => i.name !== 'Duplicate')
  expect(marked.every((i) => i.modAction && !i.adminAction)).toBe(true)
})

test('an Admin’s items are marked as Admin actions', async () => {
  Object.assign(who, { id: 'admin', admin: true, mod: true })
  const result = await items()
  expect(names(result)).toContain('Image')
  expect(result.items.find((i) => i.name === 'Rules')?.adminAction).toBe(true)
})

test('other Members, and pages without Manage, get none', async () => {
  Object.assign(who, { id: 'member' })
  expect(await items()).toMatchObject({ canManage: false, items: [] })
  Object.assign(who, { id: 'creator' })
  expect(await items('none')).toMatchObject({ canManage: false, items: [] })
})
