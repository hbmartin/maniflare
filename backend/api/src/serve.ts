import * as admin from 'firebase-admin'
import { getLocalEnv, initAdmin } from 'shared/init-admin'
import { loadSecretsToEnv, getServiceAccountCredentials } from 'common/secrets'
import { LOCAL_DEV, LOCAL_ONLY, log } from 'shared/utils'
import { listen as webSocketListen } from 'shared/websockets/server'
import { app } from './app'

if (!LOCAL_ONLY) {
  // Normal mode: initialize Firebase
  log('Api server starting up...')

  if (LOCAL_DEV) {
    initAdmin()
  } else {
    const projectId = process.env.GOOGLE_CLOUD_PROJECT
    admin.initializeApp({
      projectId,
      storageBucket: `${projectId}.appspot.com`,
    })
  }
} else {
  log('Api server starting up in LOCAL_ONLY mode...')
}

const startupProcess = async () => {
  if (LOCAL_ONLY) {
    log('LOCAL_ONLY mode: skipping Secret Manager, using env vars directly.')
  } else {
    const credentials = LOCAL_DEV
      ? getServiceAccountCredentials(getLocalEnv())
      : undefined
    await loadSecretsToEnv(credentials)
    log('Secrets loaded.')
  }

  const PORT = process.env.PORT ?? 8088
  const httpServer = app.listen(PORT, () => {
    log.info(`Serving API on port ${PORT}.`)
  })

  if (!process.env.READ_ONLY) {
    webSocketListen(httpServer, '/ws')
    log.info('Web socket server listening on /ws')
  }

  log('Server started successfully')
}
startupProcess()
