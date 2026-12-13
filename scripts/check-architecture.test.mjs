import assert from 'node:assert/strict'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'

import { test } from 'vitest'

import { checkArchitecture, findRuntimeCycle } from './check-architecture.mjs'

function runFixture(sources) {
  const root = mkdtempSync(join(tmpdir(), 'maniflare-architecture-'))
  try {
    const files = {
      'package.json': JSON.stringify({ name: 'architecture-fixture' }),
      'tsconfig.json': JSON.stringify({
        compilerOptions: {
          paths: {
            'common/*': ['./common/src/*'],
            'private-backend/*': ['./backend/api/src/*'],
            'web/*': ['./web/*'],
          },
        },
      }),
      'common/src/value.ts': 'export const value = 1',
      'client-common/src/value.ts': 'export const client = 2',
      'web/value.ts': 'export const view = 3',
      'backend/api/src/value.ts': 'export const server = 4',
      'backend/shared/src/value.ts': 'export const shared = 5',
      'backend/scheduler/src/value.ts': 'export const scheduled = 6',
      'worker/value.ts': 'export const worker = 7',
      ...sources,
    }

    for (const [filename, content] of Object.entries(files)) {
      const path = join(root, filename)
      mkdirSync(dirname(path), { recursive: true })
      writeFileSync(path, content)
    }
    const result = checkArchitecture(root, { format: 'json' })
    assert.ok(result.stdout, result.stderr)
    return { status: result.status, report: JSON.parse(result.stdout) }
  } finally {
    rmSync(root, { recursive: true, force: true })
  }
}

test('accepts app boundaries and test-only scheduler imports', () => {
  const { status, report } = runFixture({
    'common/src/ok.ts': "export { value } from './value'",
    'client-common/src/ok.ts': "export { value } from 'common/value'",
    'web/ok.ts': "export { client } from '../client-common/src/value'",
    'backend/api/src/ok.ts': "export { shared } from '../../shared/src/value'",
    'backend/shared/src/ok.ts': "export { value } from 'common/value'",
    'backend/shared/src/ok.test.ts': "export { scheduled } from '../../scheduler/src/value'",
    'backend/scheduler/src/ok.ts': "export { shared } from '../../shared/src/value'",
    'worker/ok.ts': "export const load = () => import('../backend/scheduler/src/value')",
    'installer/value.ts': 'export const local = 1',
    'installer/ok.ts': "export { local } from './value'",
  })
  assert.equal(status, 0, JSON.stringify(report.summary))
})

test('rejects forbidden relative imports, aliases, re-exports, and dynamic imports', () => {
  const { status, report } = runFixture({
    'common/src/violates.ts': "export { view } from 'web/value'",
    'client-common/src/violates.ts': "export { worker } from '../../worker/value'",
    'web/violates.ts': "export const load = () => import('private-backend/value')",
    'web/unresolved-alias.ts': "export { server } from 'api/value'",
    'backend/api/src/violates.ts': "export { view } from 'web/value'",
    'backend/shared/src/violates.ts': "export { scheduled } from '../../scheduler/src/value'",
    'installer/violates.ts': "export { value } from '../common/src/value'",
    'installer/violates.test.ts': "export { value } from '../common/src/value'",
  })
  assert.equal(status, 1)
  const findings = JSON.stringify([...report.boundary_violations, ...report.policy_violations])
  for (const file of [
    'common/src/violates.ts',
    'client-common/src/violates.ts',
    'web/violates.ts',
    'web/unresolved-alias.ts',
    'backend/api/src/violates.ts',
    'backend/shared/src/violates.ts',
    'installer/violates.ts',
    'installer/violates.test.ts',
  ]) {
    assert.ok(findings.includes(file), `Missing finding for ${file}`)
  }
})

test('rejects runtime cycles within one package', () => {
  const { status, report } = runFixture({
    'common/src/cycle-a.ts': "import { b } from './cycle-b'\nexport const a = () => b()",
    'common/src/cycle-b.ts': "import { a } from './cycle-a'\nexport const b = () => a()",
  })
  assert.equal(status, 1)
  assert.deepEqual(report.circular_dependencies[0]?.files, [
    'common/src/cycle-a.ts',
    'common/src/cycle-b.ts',
  ])
})

test('checks a runtime cycle with more than twelve modules', () => {
  const files = Array.from({ length: 13 }, (_, index) => `module-${index}.ts`)
  const graph = new Map(files.map((file, index) => [file, new Set([files[index + 1] ?? files[0]])]))
  assert.deepEqual(findRuntimeCycle(graph), [...files, files[0]])
  graph.set(files[12], new Set())
  assert.equal(findRuntimeCycle(graph), undefined)
})

test('recognizes the live application, deployment, and auth roots', () => {
  const root = resolve(import.meta.dirname, '..')
  const result = checkArchitecture(root, {
    format: 'json',
    args: ['list', '--entry-points'],
  })
  assert.equal(result.status, 0, result.stderr)
  const { entry_points: entries } = JSON.parse(result.stdout)
  const byPath = new Set(entries.map((entry) => entry.path))
  for (const path of [
    'web/pages/_app.tsx',
    'web/pages/[username]/[contractSlug].tsx',
    'worker/index.ts',
    'worker/api-only.ts',
    'installer/index.ts',
    'backend/api/src/coordinator.ts',
    'backend/shared/src/auth/cli.ts',
    'common/src/db/schema/auth.ts',
  ]) {
    assert.ok(byPath.has(path), `Missing entry point: ${path}`)
  }
})
