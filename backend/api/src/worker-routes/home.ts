import { getHomeNeedsYou, getHomeSummary } from '../home'
import type { Handlers } from './types'

// Home's sections above the Markets list: Needs you, Your line and the Get
// started checklist. The list's rows are the markets domain's.
export const homeHandlers: Handlers = {
  'home-needs-you': getHomeNeedsYou,
  'home-summary': getHomeSummary,
}
