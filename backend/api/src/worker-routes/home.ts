import { getClubBadges } from '../club-badges'
import { getClubPresence } from '../club-presence'
import { getHomeNeedsYou, getHomeSummary } from '../home'
import { getWelcome } from '../welcome'
import type { Handlers } from './types'

// Home's sections above the Markets list: Needs you, Your line and the Get
// started checklist, and the welcome page a new Member sees before Home. The
// list's rows are the markets domain's.
export const homeHandlers: Handlers = {
  'home-needs-you': getHomeNeedsYou,
  'home-summary': getHomeSummary,
  welcome: getWelcome,
  // The crown, the spoon and birthdays on avatars, and who's here now.
  'club-badges': getClubBadges,
  'club-presence': getClubPresence,
}
