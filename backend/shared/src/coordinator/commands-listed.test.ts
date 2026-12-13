import { describe, it, expect } from 'vitest'
import { readdirSync, readFileSync, statSync } from 'fs'
import { join, relative } from 'path'

// Every command defined in backend/shared must be named in the API's
// SHARED_COMMANDS (backend/api/src/coordinator.ts). The coordinator Durable
// Object registers only the commands whose modules it loads, and the bundler
// drops bare imports of shared modules (marked side-effect free), so a
// command left out works under test and is unknown in production.

const SRC = join(__dirname, '..')
const COORDINATOR = join(SRC, '../../api/src/coordinator.ts')

const sourceFiles = (dir: string): string[] =>
  readdirSync(dir).flatMap((name) => {
    const path = join(dir, name)
    if (statSync(path).isDirectory()) return sourceFiles(path)
    return name.endsWith('.ts') && !name.endsWith('.test.ts') ? [path] : []
  })

describe('commands', () => {
  const coordinator = readFileSync(COORDINATOR, 'utf8')
  const listed = coordinator.slice(
    coordinator.indexOf('export const SHARED_COMMANDS = ['),
    coordinator.indexOf(']', coordinator.indexOf('SHARED_COMMANDS = ['))
  )
  const definitions = sourceFiles(SRC).flatMap((path) =>
    Array.from(
      readFileSync(path, 'utf8').matchAll(
        /^(export )?const (\w+) = command(<[^>]*>)?\(/gm
      )
    ).map((m) => ({
      module: `shared/${relative(SRC, path).replace(/\.ts$/, '')}`,
      exported: !!m[1],
      name: m[2],
    }))
  )

  it('finds the command definitions', () => {
    expect(definitions.length).toBeGreaterThanOrEqual(9)
  })

  it.each(definitions.map((d) => [d.name, d]))(
    '%s is exported and listed in SHARED_COMMANDS',
    (_, { module, exported, name }) => {
      expect(exported).toBe(true)
      expect(listed).toMatch(new RegExp(`\\b${name}\\b`))
      expect(coordinator).toContain(`from '${module}'`)
    }
  )

  it("isn't loaded by a bare import", () => {
    expect(coordinator).not.toMatch(/^import '/m)
  })
})
