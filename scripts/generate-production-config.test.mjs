import { test, onTestFinished } from 'vitest'
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'

const generator = fileURLToPath(new URL('./generate-production-config.mjs', import.meta.url))
const outputName = '.wrangler-production.json'
const variable = 'MANIFLARE_PRODUCTION_OVERRIDES'
const overrides = {
  accountId: 'a'.repeat(32),
  hostname: 'markets.example.com',
  databaseId: '12345678-0123-4567-89ab-0123456789ab',
  kvNamespaceId: 'b'.repeat(32),
  mediaBucketName: 'example-media',
}
const base = {
  name: 'maniflare',
  main: 'worker/index.ts',
  assets: { directory: 'web/.open-next/assets', binding: 'ASSETS' },
  d1_databases: [
    { binding: 'OTHER' },
    { binding: 'DB', database_name: 'maniflare', migrations_dir: 'migrations' },
  ],
  kv_namespaces: [{ binding: 'KV' }],
  r2_buckets: [{ binding: 'MEDIA' }],
  analytics_engine_datasets: [
    { binding: 'ANALYTICS', dataset: 'maniflare_events' },
    { binding: 'METRICS', dataset: 'maniflare_metrics' },
  ],
  vars: {
    INSTANCE_NAME: 'Maniflare',
    ANALYTICS_EVENTS_DATASET: 'maniflare_events',
    ANALYTICS_METRICS_DATASET: 'maniflare_metrics',
  },
  triggers: { crons: ['* * * * *'] },
  secrets: { required: ['BETTER_AUTH_SECRET'] },
}

function runGenerator(baseConfig, input) {
  const cwd = mkdtempSync(join(tmpdir(), 'maniflare-production-config-'))
  onTestFinished(() => rmSync(cwd, { recursive: true, force: true }))
  const outputPath = join(cwd, outputName)
  const env = { ...process.env }
  delete env[variable]
  if (input !== undefined) env[variable] = input
  writeFileSync(join(cwd, 'wrangler.jsonc'), `// Shared config\n${JSON.stringify(baseConfig)}`)
  writeFileSync(outputPath, 'stale output')
  const result = spawnSync(process.execPath, [generator], {
    cwd,
    env,
    encoding: 'utf8',
    timeout: 10000,
  })
  assert.ifError(result.error)
  return { ...result, outputPath }
}

test('generates a production config from JSONC and preserves shared settings', () => {
  const result = runGenerator(base, JSON.stringify(overrides))
  assert.equal(result.status, 0, result.stderr)
  assert.deepEqual(JSON.parse(readFileSync(result.outputPath, 'utf8')), {
    ...base,
    account_id: overrides.accountId,
    workers_dev: false,
    preview_urls: false,
    routes: [{ pattern: overrides.hostname, custom_domain: true }],
    vars: { ...base.vars, INSTANCE_URL: `https://${overrides.hostname}` },
    d1_databases: [
      base.d1_databases[0],
      { ...base.d1_databases[1], database_id: overrides.databaseId },
    ],
    kv_namespaces: [{ binding: 'KV', id: overrides.kvNamespaceId }],
    r2_buckets: [{ binding: 'MEDIA', bucket_name: overrides.mediaBucketName }],
  })
})

test('applies optional branding vars to the generated Worker configuration', () => {
  const branding = {
    INSTANCE_NAME: 'Example Markets',
    INSTANCE_DESCRIPTION: 'Forecasts for our community.',
    INSTANCE_LOGO_FILE: 'logo.webp',
    INSTANCE_FAVICON_FILE: 'favicon.png',
    INSTANCE_ACCENT_COLOR: '#006c67',
  }
  const result = runGenerator(base, JSON.stringify({ ...overrides, branding }))
  assert.equal(result.status, 0, result.stderr)
  assert.deepEqual(JSON.parse(readFileSync(result.outputPath, 'utf8')).vars, {
    ...base.vars,
    ...branding,
    INSTANCE_URL: `https://${overrides.hostname}`,
  })
})

test('turns on Web Analytics with its site token', () => {
  const webAnalyticsToken = 'c'.repeat(32)
  const result = runGenerator(base, JSON.stringify({ ...overrides, webAnalyticsToken }))
  assert.equal(result.status, 0, result.stderr)
  assert.deepEqual(JSON.parse(readFileSync(result.outputPath, 'utf8')).vars, {
    ...base.vars,
    WEB_ANALYTICS_TOKEN: webAnalyticsToken,
    INSTANCE_URL: `https://${overrides.hostname}`,
  })
})

test.each([true, false])('sets the Web Analytics regional exclusion to %s', (excluded) => {
  const result = runGenerator(
    base,
    JSON.stringify({ ...overrides, webAnalyticsExcludeEeaUkCh: excluded })
  )
  assert.equal(result.status, 0, result.stderr)
  assert.equal(
    JSON.parse(readFileSync(result.outputPath, 'utf8')).vars.WEB_ANALYTICS_EXCLUDE_EEA_UK_CH,
    String(excluded)
  )
})

test('gives the instance its own Analytics Engine datasets, written and read', () => {
  const analyticsDatasets = { events: 'staging_events', metrics: 'staging_metrics' }
  const result = runGenerator(base, JSON.stringify({ ...overrides, analyticsDatasets }))
  assert.equal(result.status, 0, result.stderr)
  const config = JSON.parse(readFileSync(result.outputPath, 'utf8'))
  assert.deepEqual(config.analytics_engine_datasets, [
    { binding: 'ANALYTICS', dataset: 'staging_events' },
    { binding: 'METRICS', dataset: 'staging_metrics' },
  ])
  assert.equal(config.vars.ANALYTICS_EVENTS_DATASET, 'staging_events')
  assert.equal(config.vars.ANALYTICS_METRICS_DATASET, 'staging_metrics')
})

test('uses the configured bindings even when the reader variables are absent', () => {
  const result = runGenerator({ ...base, vars: {} }, JSON.stringify(overrides))
  assert.equal(result.status, 0, result.stderr)
  const { vars } = JSON.parse(readFileSync(result.outputPath, 'utf8'))
  assert.equal(vars.ANALYTICS_EVENTS_DATASET, 'maniflare_events')
  assert.equal(vars.ANALYTICS_METRICS_DATASET, 'maniflare_metrics')
})

const marker = 'raw-input-marker'
const missingDatabase = { ...overrides }
delete missingDatabase.databaseId

test.each([
  ['missing variable', undefined, /Set the Cloudflare Build variable/],
  ['malformed JSON', marker, /must contain valid JSON/],
  ['wrong shape', '[]', /must contain a JSON object/],
  ['missing field', JSON.stringify(missingDatabase), /databaseId is missing or invalid/],
  [
    'bad value',
    JSON.stringify({ ...overrides, hostname: `https://${marker}` }),
    /hostname is missing or invalid/,
  ],
  ['extra field', JSON.stringify({ ...overrides, extra: marker }), /unexpected field/],
  [
    'unknown branding var',
    JSON.stringify({ ...overrides, branding: { INSTANCE_URL: marker } }),
    /branding must contain only supported branding vars/,
  ],
  [
    'bad Web Analytics token',
    JSON.stringify({ ...overrides, webAnalyticsToken: marker }),
    /webAnalyticsToken is invalid/,
  ],
  [
    'non-boolean Web Analytics regional exclusion',
    JSON.stringify({ ...overrides, webAnalyticsExcludeEeaUkCh: marker }),
    /webAnalyticsExcludeEeaUkCh must be a boolean/,
  ],
  [
    'dataset name that is not an identifier',
    JSON.stringify({
      ...overrides,
      analyticsDatasets: { events: `x"; ${marker}`, metrics: 'staging_metrics' },
    }),
    /analyticsDatasets must name two different datasets/,
  ],
  [
    'one dataset for both',
    JSON.stringify({
      ...overrides,
      analyticsDatasets: { events: 'staging', metrics: 'staging' },
    }),
    /analyticsDatasets must name two different datasets/,
  ],
  [
    'non-string branding var',
    JSON.stringify({ ...overrides, branding: { INSTANCE_NAME: [marker] } }),
    /branding must contain only supported branding vars/,
  ],
])(
  'rejects invalid overrides (%s) without printing their values or retaining stale output',
  (_label, input, expected) => {
    const result = runGenerator(base, input)
    assert.equal(result.status, 1)
    assert.match(result.stderr, expected)
    assert.doesNotMatch(result.stderr, /raw-input-marker/)
    assert.equal(result.stdout, '')
    assert.equal(existsSync(result.outputPath), false)
  }
)

test('requires the production bindings in the shared config', () => {
  const result = runGenerator(
    { ...base, r2_buckets: [{ binding: 'OTHER_BUCKET' }] },
    JSON.stringify(overrides)
  )
  assert.equal(result.status, 1)
  assert.match(result.stderr, /wrangler\.jsonc is missing the MEDIA binding/)
  assert.equal(existsSync(result.outputPath), false)
})
