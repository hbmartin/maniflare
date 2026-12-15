import { getCloudflareContext } from '@opennextjs/cloudflare/cloudflare-context'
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
  webAnalyticsExcluded?: boolean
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
  WEB_ANALYTICS_EXCLUDE_EEA_UK_CH?: string
}
const fromVars = (vars: Vars): Instance => {
  const token = webAnalyticsToken(vars.WEB_ANALYTICS_TOKEN)
  const webAnalyticsExcluded = Boolean(
    token && vars.WEB_ANALYTICS_EXCLUDE_EEA_UK_CH === 'true' && isWebAnalyticsCountryExcluded()
  )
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
    webAnalyticsToken: webAnalyticsExcluded ? undefined : token,
    webAnalyticsExcluded,
  }
}

/** A Web Analytics site token is 32 hex digits; anything else leaves it off. */
const webAnalyticsToken = (value: string | undefined) => {
  const token = value?.trim()
  return token && /^[0-9a-f]{32}$/i.test(token) ? token : undefined
}

// Matches the country codes in Cloudflare's EEA/UK/Switzerland RUM exclusion.
const WEB_ANALYTICS_EXCLUDED_COUNTRIES = new Set([
  'AT', 'BE', 'BG', 'CH', 'CY', 'CZ', 'DE', 'DK', 'EE', 'ES', 'FI', 'FR', 'GB', 'GR',
  'HR', 'HU', 'IE', 'IS', 'IT', 'LI', 'LT', 'LU', 'LV', 'MT', 'NL', 'NO', 'PL', 'PT',
  'RO', 'SE', 'SI', 'SK',
])

function isWebAnalyticsCountryExcluded() {
  try {
    const country = getCloudflareContext().cf?.country
    // Cloudflare uses XX for unknown countries and T1 for Tor.
    return !country || country === 'XX' || country === 'T1' || WEB_ANALYTICS_EXCLUDED_COUNTRIES.has(country)
  } catch {
    // The request has no Cloudflare context, for example under next dev.
    return true
  }
}

export const InstanceContext = createContext<Instance>(DEFAULT_INSTANCE)

export const useInstance = () => useContext(InstanceContext)
