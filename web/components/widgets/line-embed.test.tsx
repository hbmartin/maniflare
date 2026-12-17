// @vitest-environment happy-dom

import { act, useEffect, useRef } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, expect, test, vi } from 'vitest'

import type { APIResponse } from 'common/api/schema'
import { LineEmbedView } from './line-embed'

const previews = vi.hoisted(() => new Map<string, APIResponse<'fetch-link-preview'>>())

// Every link is in view at once, and its preview is whatever the test set.
vi.mock('web/hooks/use-is-visible', () => ({
  useIsVisible: (onSeen: () => void) => {
    useEffect(onSeen, [])
    return { ref: useRef(null) }
  },
}))
vi.mock('web/hooks/use-api-getter', () => ({
  useAPIGetter: (_path: string, props: { url: string }) => ({ data: previews.get(props.url) }),
}))

let roots: Root[] = []
afterEach(() => {
  act(() => roots.forEach((root) => root.unmount()))
  roots = []
  previews.clear()
})

async function show(url: string) {
  const host = document.createElement('div')
  const root = createRoot(host)
  roots.push(root)
  act(() => root.render(<LineEmbedView embed={{ kind: 'link', url }} />))
  // The rich embed is imported once the link is seen.
  await act(async () => {
    await import('./rich-embed')
    await new Promise((resolve) => setTimeout(resolve, 0))
  })
  return host
}

const imagePreview = (url: string) => ({ url, title: '', image: url, isImage: true })

test('a link with no extension shows as an image when its preview finds one', async () => {
  const url = 'https://img.example/photo'
  previews.set(url, imagePreview(url))
  const link = (await show(url)).querySelector('a')
  expect(link?.getAttribute('href')).toBe(url)
  expect(link?.getAttribute('aria-label')).toBe('Image (opens in a new tab)')
  const img = link?.querySelector('img')
  expect(img?.getAttribute('src')).toBe(url)
  expect(img?.getAttribute('loading')).toBe('lazy')
})

test('a page still shows as its card', async () => {
  const url = 'https://news.example/story'
  previews.set(url, { url, title: 'Rain tomorrow' })
  const host = await show(url)
  expect(host.textContent).toContain('Rain tomorrow')
  expect(host.querySelector('a')?.getAttribute('aria-label')).toBeNull()
})

test('an http image stays a link: an https page would block it', async () => {
  const url = 'http://img.example/photo'
  previews.set(url, imagePreview(url))
  const host = await show(url)
  expect(host.querySelector('img')).toBeNull()
  expect(host.querySelector('a')?.textContent).toBe(url)
})

test('a failed image request restores the original link', async () => {
  const url = 'https://img.example/photo'
  previews.set(url, imagePreview(url))
  const host = await show(url)
  act(() => host.querySelector('img')!.dispatchEvent(new Event('error')))
  expect(host.querySelector('img')).toBeNull()
  expect(host.querySelector('a')?.textContent).toBe(url)
  expect(host.querySelector('a')?.getAttribute('href')).toBe(url)
})
