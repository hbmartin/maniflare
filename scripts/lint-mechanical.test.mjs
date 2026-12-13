import { expect, it } from 'vitest'

import { lintMechanical } from './lint-mechanical.mjs'

const state = 'const [a, update] = React.useState(0); const [b, save] = useState(0);'
const cases = [
  [
    'cached-intl',
    'n.toLocaleString(undefined, options); d["toLocaleDateString"]("en-US", options)',
    2,
    'n.toLocaleString(); dateTimeFormat("en-US", options).format(d)',
  ],
  [
    'persistent-local-storage',
    'window["localStorage"].clear(); localStorage.removeItem("draft"); const storage = window.localStorage; storage.clear()',
    3,
    'clearPersistentLocalState(); removePersistentLocalState("draft"); sessionStorage.clear()',
  ],
  [
    'sqlite-syntax',
    'pg.one("SELECT now(), unnest(x) WHERE id = ANY (?) FOR UPDATE")',
    4,
    'pg.one("select json_each(x), \'now()\' /* for update */"); Date.now()',
  ],
  [
    'state-updater-setter',
    state + 'update((old) => { save(1); return old })',
    1,
    state +
      'update((old) => old + 1); save(1); update((old) => { const save = () => {}; save(); return old })',
  ],
]

it.each(cases)('enforces %s with ESLint', (id, forbidden, count, allowed) => {
  expect(lintMechanical(forbidden, 'web/example.ts', [id]).map((result) => result.ruleId)).toEqual(
    Array(count).fill(id)
  )
  expect(lintMechanical(allowed, 'web/example.ts', [id])).toEqual([])
})

it('recognizes aliased setters and permits a storage key with independent ownership', () => {
  const source =
    'import { useState as state } from "react"; const [, change] = state(0); change((old) => { change(1); return old })'
  expect(lintMechanical(source, 'web/file.ts').map(({ ruleId }) => ruleId)).toEqual([
    'state-updater-setter',
  ])
  expect(
    lintMechanical('window.localStorage.removeItem(CACHED_USER_KEY)', 'web/lib/auth/client.ts')
  ).toEqual([])
})
