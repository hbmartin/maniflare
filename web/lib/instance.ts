import { createContext, useContext } from 'react'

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
  /** Where a day starts, for streaks, quests and the daily puzzle. */
  timezone: string
  /** Umami pageview analytics, when the Operator sets UMAMI_WEBSITE_ID. */
  umamiWebsiteId?: string
}

export const DEFAULT_INSTANCE: Instance = {
  name: 'Maniflare',
  timezone: DEFAULT_INSTANCE_TIMEZONE,
}

/** The branding from the Worker's vars. Server only. */
export const readInstance = (): Instance => fromVars(process.env as Vars)

type Vars = {
  INSTANCE_NAME?: string
  INSTANCE_TIMEZONE?: string
  UMAMI_WEBSITE_ID?: string
}
const fromVars = (vars: Vars): Instance => ({
  name: vars.INSTANCE_NAME?.trim() || DEFAULT_INSTANCE.name,
  timezone:
    vars.INSTANCE_TIMEZONE && isValidTimezone(vars.INSTANCE_TIMEZONE.trim())
      ? vars.INSTANCE_TIMEZONE.trim()
      : DEFAULT_INSTANCE_TIMEZONE,
  umamiWebsiteId: vars.UMAMI_WEBSITE_ID?.trim() || undefined,
})

export const InstanceContext = createContext<Instance>(DEFAULT_INSTANCE)

export const useInstance = () => useContext(InstanceContext)
