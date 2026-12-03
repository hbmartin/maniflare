import { readFileSync } from 'fs'

// List of secrets that are available to backend (api, functions, scripts, etc.)
// Edit them at:
// prod - https://console.cloud.google.com/security/secret-manager?project=mantic-markets
// dev - https://console.cloud.google.com/security/secret-manager?project=dev-mantic-markets
export const secrets = (
  [
    'API_SECRET',
    'MAILGUN_KEY',
    'SCHEDULER_AUTH_PASSWORD',
    'SUPABASE_KEY',
    'SUPABASE_JWT_SECRET',
    'SUPABASE_PASSWORD',
    'TEST_CREATE_USER_KEY',
    'REACT_APP_GIPHY_KEY',
    // HMAC key for one-click email unsubscribe links.
    'UNSUBSCRIBE_SIGNING_KEY',
    // Some typescript voodoo to keep the string literal types while being not readonly.
  ] as const
).concat()

type SecretId = (typeof secrets)[number]

// Secrets a project may not have yet. A missing one is skipped, so the code
// that reads it sees it unset, instead of stopping the API and scheduler from
// starting. Only list integrations that already cope with a missing key.
const OPTIONAL_SECRETS: ReadonlySet<string> = new Set<SecretId>([
  // Without it, emails link to the notification settings page instead of a
  // one-click unsubscribe, and /unsubscribe changes nothing.
  'UNSUBSCRIBE_SIGNING_KEY',
])

// gRPC status code for NOT_FOUND.
const GRPC_NOT_FOUND = 5

// Fetches all secrets from google cloud.
// For deployed google cloud service, no credential is needed.
// For local and Vercel deployments: requires credentials json object.
export const getSecrets = async (credentials?: any, ...ids: SecretId[]) => {
  // Loaded on demand so bundles that only import this module's names don't
  // pull in the GCP SDK.
  const { SecretManagerServiceClient } = await import(
    '@google-cloud/secret-manager'
  )
  let client: InstanceType<typeof SecretManagerServiceClient>
  if (credentials) {
    const projectId = credentials['project_id']
    client = new SecretManagerServiceClient({
      credentials,
      projectId,
    })
  } else {
    client = new SecretManagerServiceClient()
  }
  const projectId = await client.getProjectId()

  const secretIds = ids.length > 0 ? ids : secrets

  const secretValues = await Promise.all(
    secretIds.map(async (secret: string) => {
      const name = `${client.projectPath(
        projectId
      )}/secrets/${secret}/versions/latest`
      try {
        const [response] = await client.accessSecretVersion({ name })
        return response.payload!.data!.toString()
      } catch (e) {
        if (
          OPTIONAL_SECRETS.has(secret) &&
          (e as { code?: number })?.code === GRPC_NOT_FOUND
        ) {
          console.warn(`Optional secret ${secret} not found; leaving it unset.`)
          return undefined
        }
        throw e
      }
    })
  )
  const result: { [secret: string]: string } = {}
  secretIds.forEach((secret, i) => {
    const value = secretValues[i]
    if (value !== undefined) result[secret] = value
  })
  return result
}

// Fetches all secrets and loads them into process.env.
// Useful for running random backend code.
export const loadSecretsToEnv = async (credentials?: any) => {
  const allSecrets = await getSecrets(credentials)
  for (const [key, value] of Object.entries(allSecrets)) {
    if (key && value) {
      process.env[key] = value
    }
  }
}

// Get service account credentials from Vercel environment variable or local file.
export const getServiceAccountCredentials = (env: 'PROD' | 'DEV') => {
  // Vercel environment variable for service credential.
  const value =
    env === 'PROD'
      ? process.env.PROD_FIREBASE_SERVICE_ACCOUNT_KEY
      : process.env.DEV_FIREBASE_SERVICE_ACCOUNT_KEY
  if (value) {
    return JSON.parse(value)
  }

  // Local environment variable for service credential.
  const envVar = `GOOGLE_APPLICATION_CREDENTIALS_${env}`
  const keyPath = process.env[envVar]
  if (keyPath == null) {
    throw new Error(
      `Please set the ${envVar} environment variable to contain the path to your ${env} environment key file.`
    )
  }

  try {
    return JSON.parse(readFileSync(keyPath, { encoding: 'utf8' }))
  } catch {
    throw new Error(`Failed to load service account key from ${keyPath}.`)
  }
}
