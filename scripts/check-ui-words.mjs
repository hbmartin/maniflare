// `pnpm check:ui-words [path prefix…]`: the words GLOSSARY.md says to avoid,
// where Members read them: JSX text; the title, aria-label, placeholder and
// alt props; and the label, name and title of an object (a menu item, a
// filter, a tab), in web/'s components, pages, lib and hooks. Identifiers,
// imports and other strings aren't read.
//
// scripts/ui-words-allowlist.json holds the real exceptions: `words` are
// never flagged (an ordinary English sense the glossary doesn't mean), and
// `files` lets a file use some words (an Admin page about Users' accounts).
// Each entry says why.

import { existsSync, readFileSync, readdirSync, statSync } from 'node:fs'
import { join, relative, resolve, sep } from 'node:path'

import ts from 'typescript'

import { isMain } from './is-main.mjs'

const root = resolve(import.meta.dirname, '..')
const READ_PROPS = new Set(['title', 'aria-label', 'placeholder', 'alt'])
// An object's properties that become interface text: `{ label: 'Hide API bets' }`.
const READ_KEYS = new Set(['label', 'name', 'title'])
const SCANNED = ['web/components', 'web/pages', 'web/lib', 'web/hooks']

/** The glossary's terms, lower case: "limit order", "betting profit", … */
export function glossaryTerms(glossary) {
  return [...glossary.matchAll(/^\*\*(.+?)\*\*:/gm)].map(([, term]) => term.toLowerCase())
}

/**
 * Each avoided word or phrase from GLOSSARY.md's _Avoid_ lines, with the term
 * to use instead. A note after the list ("traders" only as …) or in
 * parentheses isn't a word to avoid.
 */
export function avoidedWords(glossary) {
  const words = new Map()
  let term
  for (const line of glossary.split('\n')) {
    const heading = /^\*\*(.+?)\*\*:/.exec(line)
    if (heading) term = heading[1]
    const avoid = /^_Avoid_:\s*(.+)$/.exec(line)
    if (!avoid || !term) continue
    const [list] = avoid[1].split(';')
    for (const raw of list.split(',')) {
      const word = raw
        .replace(/\(.*?\)/g, '')
        .trim()
        .toLowerCase()
      if (word && !word.includes('"')) words.set(word, term)
    }
  }
  return words
}

/** A pattern that finds `word` (and its plural) as whole words. */
const patternFor = (word) =>
  new RegExp(`(?<![\\w-])${word.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}(?:s|es)?(?![\\w-])`, 'gi')

/** The text Members read in one TS or TSX source: [line, text] pairs. */
export function readText(source, fileName = 'file.tsx') {
  const file = ts.createSourceFile(
    fileName,
    source,
    ts.ScriptTarget.Latest,
    true,
    fileName.endsWith('.ts') ? ts.ScriptKind.TS : ts.ScriptKind.TSX
  )
  const found = []
  const add = (node, raw) => {
    // As a browser shows it: a phrase wrapped across source lines is one.
    const text = raw.replace(/\s+/g, ' ')
    if (!text.trim()) return
    found.push([file.getLineAndCharacterOfPosition(node.getStart(file)).line + 1, text])
  }
  const keyName = (name) =>
    ts.isIdentifier(name) || ts.isStringLiteral(name) ? name.text : undefined
  const literalParts = (expression) => {
    if (!expression) return []
    if (ts.isStringLiteral(expression) || ts.isNoSubstitutionTemplateLiteral(expression))
      return [expression.text]
    if (ts.isTemplateExpression(expression))
      return [expression.head.text, ...expression.templateSpans.map((s) => s.literal.text)]
    if (ts.isConditionalExpression(expression))
      return [...literalParts(expression.whenTrue), ...literalParts(expression.whenFalse)]
    if (ts.isParenthesizedExpression(expression)) return literalParts(expression.expression)
    return []
  }
  const visit = (node) => {
    if (ts.isJsxText(node)) add(node, node.text)
    else if (ts.isJsxAttribute(node) && READ_PROPS.has(node.name.getText(file))) {
      const { initializer } = node
      if (initializer && ts.isStringLiteral(initializer)) add(node, initializer.text)
      else if (initializer && ts.isJsxExpression(initializer))
        for (const part of literalParts(initializer.expression)) add(node, part)
    } else if (ts.isPropertyAssignment(node) && READ_KEYS.has(keyName(node.name)))
      for (const part of literalParts(node.initializer)) add(node, part)
    else if (
      ts.isJsxExpression(node) &&
      node.parent &&
      (ts.isJsxElement(node.parent) || ts.isJsxFragment(node.parent))
    )
      // {'text'} and {cond ? 'a' : 'b'} between tags.
      for (const part of literalParts(node.expression)) add(node, part)
    ts.forEachChild(node, visit)
  }
  visit(file)
  return found
}

/**
 * Each avoided word in `text`, unless allowed. The glossary's own terms are
 * read first and set aside: "order" in "Limit order", a Ban, a Payout.
 */
export function findWords(text, words, allowed, terms = []) {
  let rest = text
  for (const term of [...terms].sort((a, b) => b.length - a.length))
    rest = rest.replace(patternFor(term), ' ')
  const hits = []
  for (const [word, term] of words) {
    if (allowed.has(word)) continue
    for (const match of rest.matchAll(patternFor(word))) hits.push({ word: match[0], term })
  }
  return hits
}

function* sources(dir) {
  for (const entry of readdirSync(dir)) {
    const path = join(dir, entry)
    if (statSync(path).isDirectory()) {
      if (entry !== 'node_modules' && !entry.startsWith('.')) yield* sources(path)
    } else if (/\.tsx?$/.test(path) && !/\.test\.tsx?$/.test(path) && !path.endsWith('.d.ts'))
      yield path
  }
}

function main() {
  const glossary = readFileSync(join(root, 'GLOSSARY.md'), 'utf8')
  const words = avoidedWords(glossary)
  const terms = glossaryTerms(glossary)
  const only = process.argv.slice(2)
  const allowlist = JSON.parse(readFileSync(join(root, 'scripts/ui-words-allowlist.json'), 'utf8'))
  const allowedEverywhere = new Set(Object.keys(allowlist.words ?? {}))
  const failures = []
  for (const dir of SCANNED) {
    for (const path of sources(join(root, dir))) {
      const name = relative(root, path).split(sep).join('/')
      if (only.length && !only.some((prefix) => name.startsWith(prefix))) continue
      const allowed = new Set([...allowedEverywhere, ...Object.keys(allowlist.files?.[name] ?? {})])
      for (const [line, text] of readText(readFileSync(path, 'utf8'), name))
        for (const { word, term } of findWords(text, words, allowed, terms))
          failures.push(`${name}:${line}: "${word}" (use ${term})`)
    }
  }
  // An exception for a file that moved or went would quietly stop applying.
  for (const name of Object.keys(allowlist.files ?? {}))
    if (!existsSync(join(root, name)))
      failures.push(`scripts/ui-words-allowlist.json: ${name} doesn't exist (moved?)`)
  if (failures.length) {
    console.error(
      [
        `${failures.length} words GLOSSARY.md says to avoid, or stale exceptions:`,
        ...failures,
        'Use the glossary term, or add a real exception to scripts/ui-words-allowlist.json with the reason.',
      ].join('\n')
    )
    process.exit(1)
  }
  console.log('Interface text uses the glossary terms.')
}

if (isMain(import.meta.url)) main()
