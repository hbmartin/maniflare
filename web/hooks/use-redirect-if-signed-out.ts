import { useEffect } from 'react'

import { leaveDeadSession } from 'web/lib/auth/client'
import { useUser } from './use-user'

/**
 * Sends the visitor to sign-in once the API says they have no session. A
 * page request without a session cookie never gets here (the Worker sends it
 * to sign-in), so this is a cookie whose session has ended: it is cleared.
 */
export const useRedirectIfSignedOut = (sessionRejected = false) => {
  const user = useUser()
  const signedOut = sessionRejected || user === null
  useEffect(() => {
    if (signedOut) leaveDeadSession()
  }, [signedOut])
}
