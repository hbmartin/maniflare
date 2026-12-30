// @vitest-environment happy-dom

import { renderToStaticMarkup } from 'react-dom/server'
import { expect, test } from 'vitest'

import { Content } from './read-content'

const render = (content: string, mentions?: string[]) =>
  renderToStaticMarkup(<Content content={content} mentions={mentions} size="md" />)
const parse = (html: string) => new DOMParser().parseFromString(html, 'text/html').body

test('plain text keeps its line breaks and escapes markup', () => {
  const html = render('Rain < 10 mm & snow\n\nAt noon.')
  expect(html).toContain('<p class="whitespace-pre-line">')
  expect(html).toContain('Rain &lt; 10 mm &amp; snow\n\nAt noon.')
  expect(render('<img src=x onerror=alert(1)>')).not.toContain('<img')
})

test('links in a line are links; a lone link is its own block', () => {
  const inline = render('Source: https://example.com/a and more')
  expect(inline).toContain('href="https://example.com/a"')
  expect(inline).toContain('noopener noreferrer ugc')

  // The server renders a lone link as a link: the embed loads on the client.
  const lone = render('Before\nhttps://example.com/page\nAfter')
  expect(lone.match(/<p /g)).toHaveLength(2)
  expect(lone).toContain('>https://example.com/page</a>')
})

test('a link in parentheses is a link, without the closing parenthesis', () => {
  const html = render('Rain at the airport (https://wx.example/airport).')
  expect(html).toContain('the airport (<a')
  expect(html).toContain('href="https://wx.example/airport"')
  expect(html).toContain('</a>).')
})

test('a lone image link shows the image, lazily', () => {
  const html = render('https://cdn.example.com/chart.png')
  expect(html).toContain('<img')
  expect(html).toContain('loading="lazy"')
  expect(html).toContain('src="https://cdn.example.com/chart.png"')
  // The image has no alt text, so its link is named for what it opens.
  expect(html).toContain('aria-label="Image (opens in a new tab)"')
})

// What migration 0029_plain_text_content.sql writes for a Market's rules,
// copied from its test in backend/shared/src/db/migrations.test.ts ("writes
// each node the way a Member would have typed it"): web can't import backend.
const MIGRATED_RULES = [
  'Rules',
  'Resolves YES at the airport (https://wx.example/a).',
  'https://example.com/same',
  '',
  'Line one',
  'line two, @alice and /bob/other',
  '- first',
  '- second',
  'more',
  '3. three',
  '4. four',
  '/media/abc123',
  'https://www.youtube.com/embed/dQw4w9WgXcQ',
  'https://news.example/story',
  'https://x.com/i/status/123',
  'quoted',
  'x = 1',
  '---',
  'secret',
].join('\n')

test('rules the plain-text migration wrote read back with their links and images', () => {
  const page = parse(render(MIGRATED_RULES))
  const link = page.querySelector('a[href="https://wx.example/a"]')
  expect(link?.textContent).toBe('https://wx.example/a')
  expect(link?.parentElement?.textContent).toContain('Resolves YES at the airport (')

  // The image node became its upload's path, alone on its line.
  const image = page.querySelector('img[src="/media/abc123"]')
  expect(image?.getAttribute('loading')).toBe('lazy')
  expect(image?.closest('a')?.getAttribute('aria-label')).toBe('Image (opens in a new tab)')
  expect(image?.closest('p')).toBeNull()

  // Embeds and link cards load on the client: here they are links.
  for (const url of [
    'https://example.com/same',
    'https://www.youtube.com/embed/dQw4w9WgXcQ',
    'https://news.example/story',
  ])
    expect(page.querySelector(`a[href="${url}"]`)?.closest('p')).toBeNull()
  expect(page.textContent).toContain('3. three')
})

test('a lone video link shows a video that loads nothing until played', () => {
  const html = render('https://cdn.example.com/clip.mp4')
  expect(html).toContain('<video')
  expect(html).toContain('preload="none"')
})

test('only the names saved with the text link, to the username as its Member spells it', () => {
  const page = parse(render('Thanks @alice, @bob: ask @ALICE.\nalice@x.test', ['Alice']))
  const links = [...page.querySelectorAll('a')]
  expect(links.map((a) => [a.textContent, a.getAttribute('href')])).toEqual([
    ['@alice', '/Alice'],
    ['@ALICE', '/Alice'],
  ])
  expect(page.textContent).toBe('Thanks @alice, @bob: ask @ALICE.\nalice@x.test')
})

test('a name inside a link stays part of the link', () => {
  const page = parse(render('See https://example.com/@alice or @alice', ['alice']))
  expect([...page.querySelectorAll('a')].map((a) => a.getAttribute('href'))).toEqual([
    'https://example.com/@alice',
    '/alice',
  ])
})

test('text saved before mentions, with no names, has no links', () => {
  expect(render('Thanks @alice')).not.toContain('href')
})
