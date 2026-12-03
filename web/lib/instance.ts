import { createContext, useContext } from 'react'

// The instance's branding, set by the Operator as Worker vars
// (wrangler.jsonc, or the dashboard) and read while rendering on the server,
// so renaming an instance needs no rebuild. OpenNext copies the Worker's vars
// into process.env for each request.

export type Instance = {
  /** Shown in titles, the nav and emails. */
  name: string
  /** Umami pageview analytics, when the Operator sets UMAMI_WEBSITE_ID. */
  umamiWebsiteId?: string
}

export const DEFAULT_INSTANCE: Instance = { name: 'Maniflare' }

/** The branding from the Worker's vars. Server only. */
export const readInstance = (): Instance => fromVars(process.env as Vars)

type Vars = { INSTANCE_NAME?: string; UMAMI_WEBSITE_ID?: string }
const fromVars = (vars: Vars): Instance => ({
  name: vars.INSTANCE_NAME?.trim() || DEFAULT_INSTANCE.name,
  umamiWebsiteId: vars.UMAMI_WEBSITE_ID?.trim() || undefined,
})

export const InstanceContext = createContext<Instance>(DEFAULT_INSTANCE)

export const useInstance = () => useContext(InstanceContext)
