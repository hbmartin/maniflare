import { readFileSync, rmSync, writeFileSync } from 'node:fs'

import ts from 'typescript'

const inputPath = 'wrangler.jsonc'
const outputPath = '.wrangler-production.json'
const variable = 'MANIFLARE_PRODUCTION_OVERRIDES'
const brandingVars = [
  'INSTANCE_NAME',
  'INSTANCE_DESCRIPTION',
  'INSTANCE_LOGO_FILE',
  'INSTANCE_FAVICON_FILE',
  'INSTANCE_ACCENT_COLOR',
]
const domainLabel = '[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?'
const overridePatterns = {
  accountId: /^[a-f0-9]{32}$/i,
  hostname: new RegExp(`^(?=.{3,253}$)(?:${domainLabel}\\.)+[a-z](?:[a-z0-9-]{0,61}[a-z0-9])?$`),
  databaseId: /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i,
  kvNamespaceId: /^[a-f0-9]{32}$/i,
  mediaBucketName: /^[a-z0-9][a-z0-9-]{1,61}[a-z0-9]$/,
}
// Optional: Cloudflare Web Analytics' site token, which turns it on.
const optionalPatterns = {
  webAnalyticsToken: /^[a-f0-9]{32}$/i,
}

function readOverrides() {
  const raw = process.env[variable]
  if (!raw) throw new Error(`Set the Cloudflare Build variable ${variable}.`)

  let overrides
  try {
    overrides = JSON.parse(raw)
  } catch {
    throw new Error(`${variable} must contain valid JSON.`)
  }
  if (!overrides || typeof overrides !== 'object' || Array.isArray(overrides)) {
    throw new Error(`${variable} must contain a JSON object.`)
  }
  if (
    Object.keys(overrides).some(
      (key) =>
        key !== 'branding' &&
        key !== 'webAnalyticsExcludeEeaUkCh' &&
        !Object.hasOwn(overridePatterns, key) &&
        !Object.hasOwn(optionalPatterns, key)
    )
  ) {
    throw new Error(`${variable} contains an unexpected field.`)
  }
  for (const [key, pattern] of Object.entries(overridePatterns)) {
    if (typeof overrides[key] !== 'string' || !pattern.test(overrides[key])) {
      throw new Error(`${variable}.${key} is missing or invalid.`)
    }
  }
  for (const [key, pattern] of Object.entries(optionalPatterns)) {
    if (
      overrides[key] !== undefined &&
      (typeof overrides[key] !== 'string' || !pattern.test(overrides[key]))
    ) {
      throw new Error(`${variable}.${key} is invalid.`)
    }
  }
  const { branding, webAnalyticsExcludeEeaUkCh } = overrides
  if (webAnalyticsExcludeEeaUkCh !== undefined && typeof webAnalyticsExcludeEeaUkCh !== 'boolean') {
    throw new Error(`${variable}.webAnalyticsExcludeEeaUkCh must be a boolean.`)
  }
  if (
    branding !== undefined &&
    (!branding ||
      typeof branding !== 'object' ||
      Array.isArray(branding) ||
      Object.entries(branding).some(
        ([key, value]) => !brandingVars.includes(key) || typeof value !== 'string'
      ))
  ) {
    throw new Error(`${variable}.branding must contain only supported branding vars as strings.`)
  }
  return overrides
}

function getBinding(bindings, name) {
  const binding = bindings?.find((entry) => entry.binding === name)
  if (!binding) throw new Error(`${inputPath} is missing the ${name} binding.`)
  return binding
}

try {
  rmSync(outputPath, { force: true })
  const {
    accountId,
    hostname,
    databaseId,
    kvNamespaceId,
    mediaBucketName,
    branding,
    webAnalyticsToken,
    webAnalyticsExcludeEeaUkCh,
  } = readOverrides()
  const { config, error } = ts.parseConfigFileTextToJson(inputPath, readFileSync(inputPath, 'utf8'))
  if (error) throw new Error(`${inputPath} could not be parsed.`)

  config.account_id = accountId
  config.workers_dev = false
  config.preview_urls = false
  config.routes = [{ pattern: hostname, custom_domain: true }]
  config.vars = {
    ...config.vars,
    ...branding,
    ...(webAnalyticsToken ? { WEB_ANALYTICS_TOKEN: webAnalyticsToken } : {}),
    ...(webAnalyticsExcludeEeaUkCh === undefined
      ? {}
      : { WEB_ANALYTICS_EXCLUDE_EEA_UK_CH: String(webAnalyticsExcludeEeaUkCh) }),
    INSTANCE_URL: `https://${hostname}`,
  }
  getBinding(config.d1_databases, 'DB').database_id = databaseId
  getBinding(config.kv_namespaces, 'KV').id = kvNamespaceId
  getBinding(config.r2_buckets, 'MEDIA').bucket_name = mediaBucketName

  writeFileSync(outputPath, `${JSON.stringify(config, null, 2)}\n`, {
    mode: 0o600,
  })
} catch (error) {
  console.error(error.message)
  process.exitCode = 1
}
