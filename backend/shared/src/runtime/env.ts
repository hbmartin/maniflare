import type {
  AnalyticsEngineDataset,
  AnalyticsSQLBinding,
  D1Database,
  DurableObjectNamespace,
  Fetcher,
  KVNamespace,
  Queue,
  R2Bucket,
  SendEmail,
  WorkerVersionMetadata,
  Workflow,
} from '@cloudflare/workers-types'

import type { BrandingAssetVars } from 'common/instance-branding'
import type { QueuedEmail } from 'shared/email/send'
import type { JobWorkflowParams } from 'shared/jobs/run-job'

/** The Worker's bindings, vars and secrets, as declared in wrangler.jsonc. */
export interface Env extends BrandingAssetVars {
  DB: D1Database
  KV: KVNamespace
  MEDIA: R2Bucket
  COORDINATOR: DurableObjectNamespace
  REALTIME: DurableObjectNamespace
  /** Absent in the API-only Worker used for local API work and tests. */
  ASSETS?: Fetcher
  /** The long scheduled jobs (shared/jobs/catalog.ts), one instance a run. */
  JOBS?: Workflow<JobWorkflowParams>
  /** Cloudflare Email Service. */
  EMAIL?: SendEmail
  /** Notification emails, sent one by one by the queue consumer. */
  EMAIL_QUEUE?: Queue<QueuedEmail>
  /** Failed email deliveries and unreadable queue bodies retained for review. */
  EMAIL_DEAD_LETTERS?: Queue<unknown>
  /** Workers Analytics Engine: what track() records. */
  ANALYTICS?: AnalyticsEngineDataset
  /**
   * Workers Analytics Engine: how the service runs, as requests, page
   * renders, job runs, emails and realtime (shared/metrics.ts).
   */
  METRICS?: AnalyticsEngineDataset
  /** Reads both Analytics Engine datasets back, for Admin → Analytics. */
  ANALYTICS_SQL?: AnalyticsSQLBinding
  /** Local commands set this to skip Wrangler's remote-only SQL stub. */
  ANALYTICS_SQL_DISABLED?: string
  /**
   * The datasets ANALYTICS and METRICS write, for the queries that read them
   * back: maniflare_events and maniflare_metrics unless the production
   * config gives this instance its own (scripts/generate-production-config.mjs).
   */
  ANALYTICS_EVENTS_DATASET?: string
  ANALYTICS_METRICS_DATASET?: string
  /** The serving Worker version: its id and its tag, the deployed commit. */
  CF_VERSION_METADATA?: WorkerVersionMetadata

  BETTER_AUTH_SECRET: string
  /** Comma-separated emails that may sign in as Admins without an Invitation. */
  INITIAL_ADMIN_EMAILS?: string
  /**
   * The address emails are sent from, on a domain set up for Cloudflare
   * Email Sending. Without it, most emails, including sign-in codes, are
   * written to Workers Logs. Movement digests wait, up to 3 days, for a
   * sender.
   */
  EMAIL_FROM?: string
  /** `log` writes emails to the logs even when EMAIL_FROM is set. */
  EMAIL_DELIVERY?: 'log' | 'email'
  /** Signs unsubscribe links. Defaults to one derived from BETTER_AUTH_SECRET. */
  UNSUBSCRIBE_SIGNING_KEY?: string
  INSTANCE_NAME?: string
  INSTANCE_DESCRIPTION?: string
  INSTANCE_ACCENT_COLOR?: string
  /**
   * The instance's address, as https://markets.example.com, for links made
   * outside a request (scheduled jobs and their emails). Requests use their
   * own origin.
   */
  INSTANCE_URL?: string
  INSTANCE_TIMEZONE?: string
  /** Turns on GIF search in the editor. */
  GIPHY_KEY?: string
  /** Turns on Cloudflare Web Analytics: the site's token, 32 hex digits. */
  WEB_ANALYTICS_TOKEN?: string
}
