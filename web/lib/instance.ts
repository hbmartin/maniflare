import { createContext, useContext } from 'react'

import { getInstanceAccentColor } from 'common/instance-accent'
import {
  BRANDING_ASSET_PATHS,
  getBrandingAsset,
  type BrandingAssetVars,
} from 'common/instance-branding'
import {
  DEFAULT_INSTANCE_TIMEZONE,
  isValidTimezone,
} from 'common/instance-timezone'

// The instance's branding, set by the Operator as Worker vars
// (wrangler.jsonc, or the dashboard) and read while rendering on the server,
// so renaming an instance needs no rebuild. OpenNext copies the Worker's vars
// into process.env for each request.

export type Instance = {
  /** Shown in titles, the nav and emails. */
  name: string
  description?: string
  logoUrl?: string
  faviconUrl?: string
  accentColor?: string
  /** Where a day starts, for streaks, quests and the daily puzzle. */
  timezone: string
  /** Umami pageview analytics, when the Operator sets UMAMI_WEBSITE_ID. */
  umamiWebsiteId?: string
  /**
   * Cloudflare Web Analytics, pageviews and Core Web Vitals, when the
   * Operator sets WEB_ANALYTICS_TOKEN.
   */
  webAnalyticsToken?: string
}

export const DEFAULT_INSTANCE: Instance = {
  name: 'Maniflare',
  timezone: DEFAULT_INSTANCE_TIMEZONE,
}

/** The bundled wordmark is uppercase. Custom names use the Operator's casing. */
export const instanceWordmark = (name: string) =>
  name === DEFAULT_INSTANCE.name ? name.toUpperCase() : name

/** The branding from the Worker's vars. Server only. */
export const readInstance = (): Instance => fromVars(process.env as Vars)

type Vars = BrandingAssetVars & {
  INSTANCE_NAME?: string
  INSTANCE_DESCRIPTION?: string
  INSTANCE_ACCENT_COLOR?: string
  INSTANCE_TIMEZONE?: string
  UMAMI_WEBSITE_ID?: string
  WEB_ANALYTICS_TOKEN?: string
}
const fromVars = (vars: Vars): Instance => {
  return {
    name: vars.INSTANCE_NAME?.trim() || DEFAULT_INSTANCE.name,
    description: vars.INSTANCE_DESCRIPTION?.trim() || undefined,
    logoUrl: getBrandingAsset(vars, 'logo')
      ? BRANDING_ASSET_PATHS.logo
      : undefined,
    faviconUrl: getBrandingAsset(vars, 'favicon')
      ? BRANDING_ASSET_PATHS.favicon
      : undefined,
    accentColor: getInstanceAccentColor(vars.INSTANCE_ACCENT_COLOR),
    timezone:
      vars.INSTANCE_TIMEZONE && isValidTimezone(vars.INSTANCE_TIMEZONE.trim())
        ? vars.INSTANCE_TIMEZONE.trim()
        : DEFAULT_INSTANCE_TIMEZONE,
    umamiWebsiteId: vars.UMAMI_WEBSITE_ID?.trim() || undefined,
    webAnalyticsToken: webAnalyticsToken(vars.WEB_ANALYTICS_TOKEN),
  }
}

/** A Web Analytics site token is 32 hex digits; anything else leaves it off. */
const webAnalyticsToken = (value: string | undefined) => {
  const token = value?.trim()
  return token && /^[0-9a-f]{32}$/i.test(token) ? token : undefined
}

export const InstanceContext = createContext<Instance>(DEFAULT_INSTANCE)

export const useInstance = () => useContext(InstanceContext)
