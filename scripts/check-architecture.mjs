import { execFileSync, spawnSync } from 'node:child_process'
import { createRequire } from 'node:module'
import { relative, resolve } from 'node:path'

import { isMain } from './is-main.mjs'
import { readSourceGraph } from './source-graph.mjs'

const require = createRequire(import.meta.url)

export function checkArchitecture(root, options = {}) {
  const result = spawnSync(
    process.execPath,
    [
      require.resolve('fallow/bin/fallow'),
      '--no-cache',
      ...(options.args ? [] : ['--fail-on-issues', '--fail-on-parse-error']),
      '--root',
      root,
      '--config',
      resolve(import.meta.dirname, '../.fallowrc.json'),
      '--format',
      options.format ?? 'human',
      ...(options.args ?? ['architecture']),
    ],
    { encoding: 'utf8' }
  )
  if (result.error) throw result.error
  return result
}

// Fallow reports cycles up to 12 modules long. Traverse the entire runtime
// graph as well, so a component that spans more modules cannot pass the gate.
export function findRuntimeCycle(graph) {
  const done = new Set()
  const active = new Map()
  const chain = []

  function walk(file) {
    if (active.has(file)) return [...chain.slice(active.get(file)), file]
    if (done.has(file)) return undefined

    active.set(file, chain.length)
    chain.push(file)
    for (const next of graph.get(file) ?? []) {
      const cycle = walk(next)
      if (cycle) return cycle
    }
    chain.pop()
    active.delete(file)
    done.add(file)
    return undefined
  }

  for (const file of graph.keys()) {
    const cycle = walk(file)
    if (cycle) return cycle
  }
  return undefined
}

function checkRuntimeGraph(root) {
  const paths = execFileSync(
    'git',
    ['ls-files', '--cached', '--others', '--exclude-standard', '-z'],
    { cwd: root, encoding: 'utf8' }
  ).split('\0')
  const files = paths.filter(
    (file) =>
      /^(?:common|client-common|web|backend|worker|installer)\//.test(file) &&
      !/(?:\.(?:test|spec)\.|^worker\/test\/)/.test(file)
  )
  return findRuntimeCycle(readSourceGraph(root, { files, includeTypeOnly: false }))
}

if (isMain(import.meta.url)) {
  const root = resolve(import.meta.dirname, '..')
  const result = checkArchitecture(root)
  process.stdout.write(result.stdout)
  process.stderr.write(result.stderr)
  process.exitCode = result.status ?? 1
  if (result.status === 0) {
    const cycle = checkRuntimeGraph(root)
    if (cycle) {
      process.stderr.write(
        `Runtime import cycle: ${cycle.map((file) => relative(root, file)).join(' -> ')}\n`
      )
      process.exitCode = 1
    }
  }
}
