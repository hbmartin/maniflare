import { adminHandlers } from './worker-routes/admin'
import { commentsHandlers } from './worker-routes/comments'
import { gamificationHandlers } from './worker-routes/gamification'
import { homeHandlers } from './worker-routes/home'
import { loansHandlers } from './worker-routes/loans'
import { manalinksHandlers } from './worker-routes/manalinks'
import { marketSetupHandlers } from './worker-routes/market-setup'
import { marketsHandlers } from './worker-routes/markets'
import { membershipHandlers } from './worker-routes/membership'
import { miscHandlers } from './worker-routes/misc'
import { notificationsHandlers } from './worker-routes/notifications'
import { resolutionHandlers } from './worker-routes/resolution'
import { transfersHandlers } from './worker-routes/transfers'
import { searchHandlers } from './worker-routes/search'
import { topicsHandlers } from './worker-routes/topics'
import { tradingHandlers } from './worker-routes/trading'
import { mergeHandlers } from './worker-routes/types'
import { usersHandlers } from './worker-routes/users'

// The endpoints the Worker serves, one map per domain in ./worker-routes.
// Every endpoint in common/api/schema.ts must be in one of them
// (worker/test/routes.test.ts checks).
export const workerHandlers = mergeHandlers({
  membership: membershipHandlers,
  users: usersHandlers,
  markets: marketsHandlers,
  home: homeHandlers,
  search: searchHandlers,
  comments: commentsHandlers,
  topics: topicsHandlers,
  notifications: notificationsHandlers,
  gamification: gamificationHandlers,
  admin: adminHandlers,
  misc: miscHandlers,
  loans: loansHandlers,
  manalinks: manalinksHandlers,
  trading: tradingHandlers,
  marketSetup: marketSetupHandlers,
  resolution: resolutionHandlers,
  transfers: transfersHandlers,
})
