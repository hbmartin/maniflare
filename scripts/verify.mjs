import { execFileSync, spawnSync } from 'node:child_process'
import { existsSync, readdirSync } from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

import { isMain } from './is-main.mjs'
import { readSourceGraph } from './source-graph.mjs'

const root = fileURLToPath(new URL('../', import.meta.url))
const sourcePath = /\.[cm]?[jt]sx?$/
const docPath = /(?:^|\/)(?:README(?:\.[^/]+)?|[^/]+\.(?:md|mdx))$/
const formats = /\.(?:[cm]?[jt]sx?|jsonc?|css|scss|yml|yaml|html|mdx?|svg)$/
const routeDir = 'backend/api/src/worker-routes/'
const workerSuite = (file) => /^worker\/test\/.+\.test\.ts$/.test(file)
const git = (args) =>
  execFileSync('git', args, { cwd: root, encoding: 'utf8', maxBuffer: 16 * 1024 * 1024 }).trimEnd()
const baseStages = [
  'build:ci',
  'typecheck',
  'lint',
  'lint:typed',
  'format:check',
  'check:architecture',
  'check:dead-code',
  'test',
]

function diffPaths(data) {
  const entries = data.split('\0').filter(Boolean)
  const paths = []
  for (let index = 0; index < entries.length; index++) {
    const status = entries[index]
    paths.push(entries[++index])
    if (/^[RC]/.test(status)) paths.push(entries[++index])
  }
  return paths
}

function fileChanges(base) {
  const diff = ['diff', '--name-status', '--find-renames', '-z']
  const files = [
    ...diffPaths(git([...diff, base, '--'])),
    ...diffPaths(git([...diff, '--cached', '--'])),
    ...diffPaths(git([...diff, '--'])),
    ...git(['ls-files', '--others', '--exclude-standard', '-z']).split('\0').filter(Boolean),
  ]
  return [...new Set(files)].sort()
}

function gitBase(given) {
  return given
    ? git(['rev-parse', '--verify', '--end-of-options', given + '^{commit}'])
    : git(['merge-base', 'HEAD', 'origin/main'])
}

function sourceFiles(dir) {
  const files = []
  for (const entry of readdirSync(path.join(root, dir), { withFileTypes: true })) {
    const relative = path.posix.join(dir, entry.name)
    if (entry.isDirectory()) files.push(...sourceFiles(relative))
    else if (entry.isFile() && sourcePath.test(entry.name)) files.push(relative)
  }
  return files
}

// Worker suites that call endpoints of several domains over HTTP, so no import
// ties them to the API files they exercise: any API change runs them.
export const crossDomainSuites = [
  'client-reads',
  'coordinator',
  'invitation-policy',
  'jobs',
  'realtime',
  'realtime-hibernation',
].map((name) => `worker/test/${name}.test.ts`)

// Worker suites that exercise the Worker's own routing, email queues or
// static assets, which only changes to worker/, backend/shared or
// configuration reach, and those run every suite.
export const fullRunOnlySuites = ['branding-assets', 'email-dlq', 'page-gate'].map(
  (name) => `worker/test/${name}.test.ts`
)

function domainTests(changed) {
  const files = sourceFiles('backend/api/src')
  const suiteFiles = sourceFiles('worker/test')
  const graph = readSourceGraph(root, { files: [...files, ...suiteFiles] })
  const routes = files.filter((file) => file.startsWith(routeDir) && !file.endsWith('/types.ts'))
  const suites = new Set()

  for (const file of changed) {
    const target = path.join(root, file)
    const reaches = (entry, seen = new Set()) => {
      if (entry === target) return true
      if (seen.has(entry)) return false
      seen.add(entry)
      return [...(graph.get(entry) ?? [])].some((edge) => reaches(edge, seen))
    }
    const matching = routes.filter((route) => reaches(path.join(root, route)))
    if (!matching.length) return []
    // Suites that import the changed module, such as daily-profit's handler.
    for (const suite of suiteFiles.filter(workerSuite)) {
      if (reaches(path.join(root, suite))) suites.add(suite)
    }
    for (const route of matching) {
      const domain = path.basename(route, '.ts')
      const suite = 'worker/test/' + (domain === 'manalinks' ? 'transfers' : domain) + '.test.ts'
      if (!existsSync(path.join(root, suite))) return []
      suites.add(suite)
      if (domain === 'trading') suites.add('worker/test/trading-concurrency.test.ts')
    }
  }
  return [...suites, 'worker/test/routes.test.ts'].sort()
}

const webkitPath =
  /^(?:web\/(?:components\/(?:auth\/|auth-context\.tsx)|hooks\/use-mobile-scroll-restoration|lib\/(?:auth\/|back-history)|pages\/(?:sign-in|onboarding))|backend\/(?:api\/src\/hono\/auth|shared\/src\/auth\/)|worker\/(?:fetch|origin)\.ts|common\/src\/auth|e2e\/(?:auth-|sign-in-link|codes|playwright|serve)|(?:pnpm-lock\.yaml|package\.json|web\/package\.json)$)/
export function selections(files) {
  return {
    migrations: files.some((file) => /^migrations\/.*\.sql$/.test(file)),
    webkit: files.some((file) => webkitPath.test(file)),
  }
}

const pnpm = (reason, ...args) => ({ bin: 'pnpm', args, reason })
const script = (name, reason, ...args) => pnpm(reason, 'run', name, ...args)
const fullLocal = () => baseStages.map((name) => script(name, 'standard local verification'))

export function affectedPlan(files, chooseDomains = domainTests) {
  const changes = files.filter((file) => !docPath.test(file))
  const stages = new Map()
  const add = (name, reason, ...args) => {
    if (!stages.has(name)) stages.set(name, script(name, reason, ...args))
  }
  const broad = changes.some(
    (file) =>
      !/^(common|client-common|web|backend\/(?:api|shared|scheduler)|worker|installer|e2e|migrations|scripts)\//.test(
        file
      ) ||
      /(?:^|\/)(?:package\.json|tsconfig[^/]*\.json|\.eslintrc[^/]*|vitest\.config\.mts|wrangler\.jsonc)$/.test(
        file
      )
  )
  if (broad) {
    const reason = 'configuration or an unclassified file can affect multiple packages'
    return [...fullLocal(), script('test:worker', reason), script('test:installer', reason)]
  }

  const has = (prefix) => changes.some((file) => file.startsWith(prefix))
  const common = has('common/')
  const shared = has('backend/shared/')
  const api = has('backend/api/')
  const worker = has('worker/')
  const scheduler = has('backend/scheduler/')
  const client = has('client-common/')
  const web = has('web/')
  const installer = has('installer/')
  const migrations = has('migrations/')
  const scripts = has('scripts/')
  if (common || shared || api || worker || scheduler || migrations) {
    add('build:ci', 'TypeScript consumers read common and shared build outputs')
  }
  if (common || web || client) add('typecheck:web', 'web or a client dependency changed')
  if (common || shared || api) add('typecheck:api', 'API or a dependency changed')
  if (common || shared || scheduler) add('typecheck:scheduler', 'scheduler or a dependency changed')
  if (common || shared || scheduler || migrations)
    add('typecheck:shared-tests', 'shared test inputs changed')
  if (common || shared || scheduler || api || worker || migrations)
    add('typecheck:worker', 'Worker or an input changed')
  if (has('e2e/')) add('typecheck:e2e', 'browser tests changed')
  if (installer) add('typecheck:installer', 'installer changed')

  const lintPaths = [
    ...new Set(
      changes.flatMap(
        (file) =>
          file.match(
            /^(backend\/(?:api|shared|scheduler)|common|client-common|web|worker|installer|e2e|scripts)\//
          )?.[1] ?? []
      )
    ),
  ]
  if (lintPaths.length) {
    stages.set(
      'eslint',
      pnpm(
        'lint affected packages',
        'exec',
        'eslint',
        '--ext',
        '.ts,.tsx,.mts,.mjs,.js,.cjs',
        '--max-warnings',
        '0',
        ...lintPaths.sort()
      )
    )
    const changedSources = changes.filter((file) => sourcePath.test(file))
    if (changedSources.length)
      add('lint:mechanical', 'mechanical ESLint rules on changed sources', ...changedSources)
  }
  if (worker || scheduler || shared || changes.includes('backend/api/src/coordinator.ts'))
    add('lint:typed', 'checks scoped Worker or backend promises')
  if (files.length) add('format:check', 'check formatting')
  if (changes.length) add('check:architecture', 'check resolved import boundaries and cycles')
  if (changes.some((file) => sourcePath.test(file)))
    add('check:dead-code', 'a change can leave an export or file without a use')
  if (common) add('test:common', 'common changed')
  if (common || shared || scheduler || migrations || api)
    add('test:backend', 'backend or a dependency changed')
  if (common || web || client) add('test:web', 'web or a client dependency changed')
  if (scripts || common || shared || api || scheduler || worker)
    add('test:scripts', 'check scripts, or the sources the coordination check reads, changed')
  if (installer) add('test:installer', 'installer changed')
  if (common || shared || scheduler || migrations || worker || api) {
    const workerPaths = changes.filter((file) => file.startsWith('worker/'))
    const apiPaths = changes.filter((file) => file.startsWith('backend/api/'))
    if (
      common ||
      shared ||
      scheduler ||
      migrations ||
      workerPaths.some((file) => !workerSuite(file))
    ) {
      add('test:worker', 'shared changes can affect every Worker domain')
    } else {
      const resolved = api ? chooseDomains(apiPaths) : []
      const crossDomain = resolved.length ? crossDomainSuites : []
      const suites = [...new Set([...resolved, ...crossDomain, ...workerPaths])].sort()
      if (api && !resolved.length)
        add('test:worker', 'API impact could not be mapped to route domains')
      else add('test:worker', 'matching Worker domain or changed Worker test', ...suites)
    }
  }
  return [...stages.values()]
}

function execute(stage) {
  const { status, error } = spawnSync(stage.bin, stage.args, { cwd: root, stdio: 'inherit' })
  if (error) throw error
  if (status !== 0) process.exit(status ?? 1)
}

function fullPlan(base, extras) {
  return [
    ...fullLocal(),
    script('check:diff-policy', 'PR policy protections', base),
    script('db:generate', 'regenerate migration metadata'),
    {
      bin: 'git',
      args: ['diff', '--exit-code', 'HEAD', '--', 'migrations'],
      reason: 'check migration drift',
    },
    script('auth:generate', 'regenerate better-auth tables'),
    {
      bin: 'git',
      args: ['diff', '--exit-code', 'HEAD', '--', 'common/src/db/schema/auth.ts'],
      reason: 'check auth schema drift',
    },
    script('test:worker', 'full Workerd suite'),
    script('test:installer', 'full installer suite'),
    script('build', 'build the candidate Worker once'),
    script('check:bundle', 'portable Worker bundle budget and live registrations'),
    script('check:production-config', 'dry-run production Worker config', '--base', base),
    ...(extras.migrations
      ? [script('check:d1-upgrade', 'SQL migrations changed', '--base', base)]
      : []),
    script('test:e2e', 'full Chromium suite'),
    ...(extras.webkit ? [script('test:e2e:webkit', 'auth or navigation changed')] : []),
  ]
}

function argumentsFor(args) {
  const modes = new Set(['--full', '--affected', '--format-changed', '--ci-selection'])
  let mode
  let base
  let print = false
  for (let index = 0; index < args.length; index++) {
    const option = args[index]
    if (option === '--base' && base === undefined) {
      base = args[++index]
      if (!base || base.startsWith('-')) throw new Error('--base requires a Git revision')
    } else if (option === '--plan' && !print) {
      print = true
    } else if (modes.has(option) && !mode) {
      mode = option
    } else {
      throw new Error('Unexpected or duplicate option ' + option)
    }
  }
  return { mode, base, print }
}

function display({ bin, args, reason }) {
  const readable = args.map((arg) => (/^[\w:/.-]+$/.test(arg) ? arg : JSON.stringify(arg)))
  console.log(bin + ' ' + readable.join(' ') + '  # ' + reason)
}

function main() {
  const options = argumentsFor(process.argv.slice(2))
  const base = options.mode ? gitBase(options.base) : undefined
  const files = base ? fileChanges(base) : []
  const extras = selections(files)
  if (options.mode === '--ci-selection') {
    for (const [key, value] of Object.entries(extras)) console.log(key + '=' + value)
    return
  }
  if (options.mode === '--format-changed') {
    const paths = files.filter((file) => formats.test(file) && existsSync(path.join(root, file)))
    if (paths.length) {
      const stage = pnpm(
        'format files in the diff',
        'exec',
        'oxfmt',
        '--no-error-on-unmatched-pattern',
        '--',
        ...paths.map((file) => './' + file)
      )
      if (options.print) display(stage)
      else execute(stage)
    }
    return
  }
  const steps =
    options.mode === '--full'
      ? fullPlan(base, extras)
      : options.mode === '--affected'
        ? affectedPlan(files)
        : fullLocal()
  if (options.print) {
    if (base) console.log('Base ' + base)
    if (!steps.length) console.log('No affected checks')
    for (const stage of steps) display(stage)
    return
  }
  for (const stage of steps) {
    display(stage)
    execute(stage)
  }
}

if (isMain(import.meta.url)) {
  main()
}
