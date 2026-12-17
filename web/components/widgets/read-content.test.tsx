import { renderToStaticMarkup } from 'react-dom/server'
import { expect, test } from 'vitest'

import { Content } from './read-content'

const render = (content: string) => renderToStaticMarkup(<Content content={content} size="md" />)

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
})

test('a lone video link shows a video that loads nothing until played', () => {
  const html = render('https://cdn.example.com/clip.mp4')
  expect(html).toContain('<video')
  expect(html).toContain('preload="none"')
})

test('@names are text while mentions are off', () => {
  expect(render('Thanks @alice')).not.toContain('href')
})
