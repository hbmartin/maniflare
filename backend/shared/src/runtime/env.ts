import type {
  D1Database,
  DurableObjectNamespace,
  Fetcher,
  KVNamespace,
  R2Bucket,
} from '@cloudflare/workers-types'

/** The Worker's bindings, vars and secrets, as declared in wrangler.jsonc. */
export interface Env {
  DB: D1Database
  KV: KVNamespace
  MEDIA: R2Bucket
  COORDINATOR: DurableObjectNamespace
  REALTIME: DurableObjectNamespace
  /** Absent in the API-only Worker used for local API work and tests. */
  ASSETS?: Fetcher
  WORKER_SELF_REFERENCE?: Fetcher

  BETTER_AUTH_SECRET: string
  /** Comma-separated emails that may sign in as Admins without an Invitation. */
  INITIAL_ADMIN_EMAILS?: string
  /** `log` writes sign-in codes to Workers Logs instead of emailing them. */
  AUTH_EMAIL_DELIVERY?: 'log' | 'email'
  INSTANCE_NAME?: string
  /**
   * The instance's address, as https://markets.example.com, for links made
   * outside a request (scheduled jobs and their emails). Requests use their
   * own origin.
   */
  INSTANCE_URL?: string
  INSTANCE_TIMEZONE?: string
  /** Turns on GIF search in the editor. */
  GIPHY_KEY?: string
}
