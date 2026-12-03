import * as express from 'express'
import { health } from './health'
import { claimmanalink } from './claim-manalink'
import { creategroup } from './create-group'
import { unsubscribe } from './unsubscribe'
import { markallnotifications } from './mark-all-notifications'
import { updatememberrole } from './update-group-member-role'
import { updategroupprivacy } from './update-group-privacy'
import { getuserisgroupmember } from './get-user-is-group-member'
import { completequest } from './complete-quest'
import { getsupabasetoken } from './get-supabase-token'
import { deleteMarket } from './delete-market'
import { followtopic } from './follow-topic'
import { leagueActivity } from './league-activity'
import { updategroup } from './update-group'
import { cancelbounty } from './cancel-bounty'
import { searchgiphy } from './search-giphy'
import { followUser } from './follow-user'
import { editanswercpmm } from 'api/edit-answer'
import { createchartannotation } from 'api/create-chart-annotation'
import { deletechartannotation } from 'api/delete-chart-annotation'

import { allowCorsUnrestricted, apiErrorHandler } from './app'
import { RequestHandler } from 'express'

// Untyped routes that predate common/api/schema.ts. Phase 2 of the Cloudflare
// port moves each into the typed schema and deletes this file.
const apiRoute = (endpoint: RequestHandler) => {
  return [
    allowCorsUnrestricted,
    express.json(),
    endpoint,
    apiErrorHandler,
  ] as const
}

export const addOldRoutes = (app: express.Application) => {
  app.get('/health', ...apiRoute(health))
  app.get('/unsubscribe', ...apiRoute(unsubscribe))
  app.post('/unsubscribe', ...apiRoute(unsubscribe))

  app.post('/claimmanalink', ...apiRoute(claimmanalink))
  app.post('/creategroup', ...apiRoute(creategroup))
  app.post('/updategroup', ...apiRoute(updategroup))
  app.post('/markallnotifications', ...apiRoute(markallnotifications))
  app.post('/updatememberrole', ...apiRoute(updatememberrole))
  app.post('/updategroupprivacy', ...apiRoute(updategroupprivacy))
  app.post('/getuserisgroupmember', ...apiRoute(getuserisgroupmember))
  app.post('/completequest', ...apiRoute(completequest))
  app.get('/getsupabasetoken', ...apiRoute(getsupabasetoken))
  app.post('/delete-market', ...apiRoute(deleteMarket))
  app.post('/follow-topic', ...apiRoute(followtopic))
  app.post('/league-activity', ...apiRoute(leagueActivity))
  app.post('/cancel-bounty', ...apiRoute(cancelbounty))
  app.post('/edit-answer-cpmm', ...apiRoute(editanswercpmm))
  app.post('/searchgiphy', ...apiRoute(searchgiphy))
  app.post('/follow-user', ...apiRoute(followUser))
  app.post('/create-chart-annotation', ...apiRoute(createchartannotation))
  app.post('/delete-chart-annotation', ...apiRoute(deletechartannotation))
  // Catch 404 errors - this should be the last route
  app.use(allowCorsUnrestricted, (req, res) => {
    res
      .status(404)
      .set('Content-Type', 'application/json')
      .json({
        message: `The requested route '${req.path}' does not exist. Please check your URL for any misspellings or refer to app.ts`,
      })
  })
}
