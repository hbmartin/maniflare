import { afterEach, describe, expect, it, vi } from 'vitest'

import { lineEmbed, textLines } from './line-embed'

const ORIGIN = 'https://club.example'

afterEach(() => vi.unstubAllGlobals())
const atInstance = () => vi.stubGlobal('location', { origin: ORIGIN })

describe('lineEmbed', () => {
  it('embeds only a line that is a lone http(s) link', () => {
    expect(lineEmbed('just words')).toBeUndefined()
    expect(lineEmbed('see https://example.com')).toBeUndefined()
    expect(lineEmbed('https://example.com and more')).toBeUndefined()
    expect(lineEmbed('javascript:alert(1)')).toBeUndefined()
    expect(lineEmbed('  https://example.com/page  ')).toEqual({
      kind: 'link',
      url: 'https://example.com/page',
    })
  })

  it('shows https images, Giphy included, and uploads here', () => {
    atInstance()
    expect(lineEmbed('https://cdn.example.com/a/b.PNG?x=1')?.kind).toBe('image')
    expect(lineEmbed('https://media2.giphy.com/media/abc/giphy.gif?cid=1')?.kind).toBe('image')
    expect(lineEmbed(`${ORIGIN}/media/abc123`)?.kind).toBe('image')
    expect(lineEmbed(`${ORIGIN}/media/report.pdf`)?.kind).toBe('link')
    // An upload's path alone, as text written before ADR 0008 kept it.
    expect(lineEmbed('/media/abc123')).toEqual({ kind: 'image', url: '/media/abc123' })
    expect(lineEmbed('/media/chart.png')?.kind).toBe('image')
    expect(lineEmbed('/media/report.pdf')).toBeUndefined()
    expect(lineEmbed('/alice/will-it-rain')).toBeUndefined()
    // An http image would be mixed content on an https page.
    expect(lineEmbed('http://cdn.example.com/a.png')?.kind).toBe('link')
  })

  it('shows https video files', () => {
    expect(lineEmbed('https://cdn.example.com/clip.mp4')?.kind).toBe('video')
    expect(lineEmbed('https://cdn.example.com/clip.webm')?.kind).toBe('video')
    expect(lineEmbed('https://cdn.example.com/clip.mov')?.kind).toBe('link')
  })

  it('finds YouTube videos in their address forms', () => {
    for (const url of [
      'https://www.youtube.com/watch?v=dQw4w9WgXcQ&t=10',
      'https://youtu.be/dQw4w9WgXcQ',
      'https://m.youtube.com/watch?v=dQw4w9WgXcQ',
      'https://www.youtube.com/shorts/dQw4w9WgXcQ',
      'https://www.youtube.com/embed/dQw4w9WgXcQ',
    ])
      expect(lineEmbed(url)).toEqual({ kind: 'youtube', url, id: 'dQw4w9WgXcQ' })
    expect(lineEmbed('https://www.youtube.com/@channel')?.kind).toBe('link')
    expect(lineEmbed('https://www.youtube.com/watch?v=short')?.kind).toBe('link')
  })

  it('shows a Market in this Club as its card, and other sites as links', () => {
    atInstance()
    expect(lineEmbed(`${ORIGIN}/alice/will-it-rain`)).toEqual({
      kind: 'market',
      url: `${ORIGIN}/alice/will-it-rain`,
      market: { username: 'alice', slug: 'will-it-rain', origin: ORIGIN },
    })
    expect(lineEmbed('https://elsewhere.example/alice/will-it-rain')?.kind).toBe('link')
    // An app route with two parts isn't a Market.
    expect(lineEmbed(`${ORIGIN}/club/leaderboard`)?.kind).toBe('link')
  })
})

describe('textLines', () => {
  it('keeps every line, blank ones included', () => {
    expect(textLines('a\r\n\nhttps://example.com').map((l) => [l.line, l.embed?.kind])).toEqual([
      ['a', undefined],
      ['', undefined],
      ['https://example.com', 'link'],
    ])
  })
})
