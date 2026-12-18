import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { escapeRegExp } from 'lodash'
import { describe, expect, it } from 'vitest'

// web/public/robots.txt, read the way RFC 9309 says a crawler reads it. A
// crawler follows the groups that name it, or else `*`. The longest matching
// rule wins, and Allow wins a tie.

type Rule = { allow: boolean; pattern: string }
type Group = { agents: string[]; rules: Rule[] }

const groups = parseRobots(readFileSync(join(import.meta.dirname, '../public/robots.txt'), 'utf8'))
const previewAgents = groups.flatMap((group) => group.agents).filter((agent) => agent !== '*')

const marketLink = '/alice/will-the-club-spot-an-owl'
const previewPaths = [marketLink, marketLink + '?tab=bets', '/media/market-banners/m1/pond.png']
const privatePaths = [
  '/',
  '/home',
  '/sign-in',
  '/api/me',
  '/api/v0/market/m1',
  '/media/user-images/alice/pond.png',
  '/link/abc',
  '/_next/static/chunks/main.js',
  '/_next/data/build/alice/will-the-club-spot-an-owl.json',
]

describe('robots.txt', () => {
  it('names the link preview services Markets are shared through', () => {
    expect(previewAgents).toEqual(
      expect.arrayContaining([
        'twitterbot',
        'facebookexternalhit',
        'linkedinbot',
        'discordbot',
        'slackbot-linkexpanding',
      ])
    )
  })

  it('lets each preview service fetch Market links and their banners, and nothing else', () => {
    for (const agent of previewAgents) {
      for (const path of previewPaths) expect(canFetch(agent, path), `${agent} ${path}`).toBe(true)
      for (const path of privatePaths) expect(canFetch(agent, path), `${agent} ${path}`).toBe(false)
    }
  })

  it('keeps every other crawler out, search engines and AI crawlers included', () => {
    const others = [
      '*',
      'Googlebot',
      'Bingbot',
      'Applebot',
      'Applebot-Extended',
      'Google-Extended',
      'GPTBot',
      'ChatGPT-User',
      'CCBot',
      'ClaudeBot',
      'meta-externalagent',
      'PerplexityBot',
      'Bytespider',
    ]
    for (const agent of others) {
      if (agent !== '*') expect(previewAgents).not.toContain(agent.toLowerCase())
      for (const path of [...previewPaths, ...privatePaths])
        expect(canFetch(agent, path), `${agent} ${path}`).toBe(false)
    }
  })
})

function parseRobots(text: string) {
  const parsed: Group[] = []
  let current: Group | undefined
  for (const line of text.split('\n')) {
    const match = /^\s*([\w-]+)\s*:\s*([^#]*?)\s*(?:#.*)?$/.exec(line)
    if (!match) continue
    const field = match[1].toLowerCase()
    const value = match[2]
    if (field === 'user-agent') {
      // Agent lines that follow a rule start a new group.
      if (!current || current.rules.length) parsed.push((current = { agents: [], rules: [] }))
      current.agents.push(value.toLowerCase())
    } else if (field === 'allow' || field === 'disallow') {
      if (!current) throw new Error('A rule comes before any User-agent: ' + line)
      if (value) current.rules.push({ allow: field === 'allow', pattern: value })
    }
  }
  return parsed
}

function canFetch(agent: string, path: string) {
  const token = agent.toLowerCase()
  const named = groups.filter((group) => group.agents.includes(token))
  const followed = named.length ? named : groups.filter((group) => group.agents.includes('*'))
  let best: Rule | undefined
  for (const rule of followed.flatMap((group) => group.rules)) {
    if (!matches(rule.pattern, path)) continue
    const longer = !best || rule.pattern.length > best.pattern.length
    const tie = !!best && rule.pattern.length === best.pattern.length
    if (longer || (tie && rule.allow)) best = rule
  }
  return best?.allow ?? true
}

function matches(pattern: string, path: string) {
  const anchored = pattern.endsWith('$')
  const body = anchored ? pattern.slice(0, -1) : pattern
  const source = body.split('*').map(escapeRegExp).join('.*')
  return new RegExp('^' + source + (anchored ? '$' : '')).test(path)
}
