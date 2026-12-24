import { getClubBadges } from '../club-badges'
import { getClubPresence } from '../club-presence'
import { getHomeSummary } from '../home'
import { getWelcome } from '../welcome'
import type { Handlers } from './types'

// Home above the Markets list: Your line, the Get started checklist and the
// greeting's Market to resolve, and the welcome page a new Member sees before
// Home. The list's rows are the markets domain's.
export const homeHandlers: Handlers = {
  'home-summary': getHomeSummary,
  welcome: getWelcome,
  // The crown, the spoon and birthdays on avatars, and who's here now.
  'club-badges': getClubBadges,
  'club-presence': getClubPresence,
}
