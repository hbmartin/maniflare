import { describe, expect, it } from 'vitest'

import { avoidedWords, findWords, glossaryTerms, readText } from './check-ui-words.mjs'

const glossary = `
**Member**:
Someone in the Club.
_Avoid_: user, account; "traders" only as the count of **Members** who bet on one **Market**

**Bet**:
_Avoid_: trade, order

**Limit order**:
_Avoid_: limit bet

**Betting profit**:
_Avoid_: profit (except on a single **Position**), P&L
`

describe('avoidedWords', () => {
  it('reads each _Avoid_ list, leaving out notes', () => {
    expect([...avoidedWords(glossary)]).toEqual([
      ['user', 'Member'],
      ['account', 'Member'],
      ['trade', 'Bet'],
      ['order', 'Bet'],
      ['limit bet', 'Limit order'],
      ['profit', 'Betting profit'],
      ['p&l', 'Betting profit'],
    ])
  })
})

describe('findWords', () => {
  const words = avoidedWords(glossary)
  const terms = glossaryTerms(glossary)
  const find = (text, allowed = new Set()) =>
    findWords(text, words, allowed, terms).map((hit) => hit.word)

  it('finds whole words and their plurals, in any case', () => {
    expect(find('Users can trade')).toEqual(['Users', 'trade'])
    expect(find('Trades and orders')).toEqual(['Trades', 'orders'])
    expect(find('A trader, a reorder, user-friendly')).toEqual([])
  })

  it('sets the glossary terms aside first', () => {
    expect(find('Cancel your limit orders')).toEqual([])
    expect(find('Betting profit, and profit')).toEqual(['profit'])
  })

  it('skips allowed words', () => {
    expect(find('Your account', new Set(['account']))).toEqual([])
  })
})

describe('readText', () => {
  it('reads JSX text, the four props, and literals between tags', () => {
    const source = `
      import { trade } from './user'
      const label = 'trade'
      export const A = ({ open }) => (
        <div title="Your trades" className="user" data-x="user">
          Place a trade
          <input placeholder={'Search users'} aria-label={\`Bet \${1} account\`} />
          {open ? 'Open orders' : 'No orders'}
          <img alt="" />
        </div>
      )`
    expect(readText(source).map(([, text]) => text.trim())).toEqual([
      'Your trades',
      'Place a trade',
      'Search users',
      'Bet',
      'account',
      'Open orders',
      'No orders',
    ])
  })

  it('reads a phrase wrapped across lines as one, so it matches', () => {
    const source = `export const A = () => (
      <p>
        Place a limit
        bet now
      </p>
    )`
    const [[, text]] = readText(source)
    expect(text.trim()).toBe('Place a limit bet now')
    expect(findWords(text, avoidedWords(glossary), new Set()).map((h) => h.word)).toEqual([
      'limit bet',
    ])
  })

  it('reads the label, name and title of an object, in .ts files too', () => {
    const source = `
      const sorts: { label: string }[] = [{ label: 'Highest profit', field: 'profit' }]
      export const items = [{ name: 'Your trades', 'title': \`\${n} orders\` }]
      const toggle = createToggle<boolean>('x', { label: 'Hide API trades', key: 'user' })`
    expect(readText(source, 'web/hooks/example.ts').map(([, text]) => text)).toEqual([
      'Highest profit',
      'Your trades',
      ' orders',
      'Hide API trades',
    ])
  })
})
