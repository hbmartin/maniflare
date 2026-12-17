// @vitest-environment happy-dom
import assert from 'node:assert/strict'
import { act } from 'react'
import { createRoot } from 'react-dom/client'
import { expect, it, vi } from 'vitest'

import { DangerAction, DangerZone } from './danger-zone'

;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true

const buttonNamed = (name: string) =>
  [...document.querySelectorAll('button')].find((b) => b.textContent === name)

it('asks before it acts, and does nothing on Cancel', async () => {
  const onConfirm = vi.fn(async () => {})
  const container = document.createElement('div')
  document.body.append(container)
  const root = createRoot(container)
  act(() =>
    root.render(
      <DangerZone>
        <DangerAction
          title="Refresh all clients"
          description="Reloads the app for everyone."
          action="Refresh all clients"
          confirm={{ title: 'Reload the app for everyone connected?', body: 'Drafts are lost.' }}
          onConfirm={onConfirm}
          status="Refresh sent."
        />
      </DangerZone>
    )
  )
  assert.equal(container.querySelector('h2')?.textContent, 'Danger zone')
  assert.equal(container.querySelector('[role="status"]')?.textContent, 'Refresh sent.')

  await act(async () => buttonNamed('Refresh all clients')!.click())
  const dialog = document.querySelector('[role="dialog"]')
  assert.ok(dialog, 'the confirmation opens')
  expect(dialog!.textContent).toContain('Reload the app for everyone connected?')
  await act(async () => buttonNamed('Cancel')!.click())
  expect(onConfirm).not.toHaveBeenCalled()

  await act(async () => buttonNamed('Refresh all clients')!.click())
  const confirmButtons = [...document.querySelectorAll('[role="dialog"] button')].filter(
    (b) => b.textContent === 'Refresh all clients'
  )
  await act(async () => (confirmButtons[0] as HTMLButtonElement).click())
  expect(onConfirm).toHaveBeenCalledOnce()

  act(() => root.unmount())
  container.remove()
})
