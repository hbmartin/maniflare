import type { BetterAuthPlugin } from 'better-auth'
import {
  APIError,
  createAuthEndpoint,
  formCsrfMiddleware,
} from 'better-auth/api'
import { setSessionCookie } from 'better-auth/cookies'
import { revokeUnprovenAccountAccess } from 'better-auth/db'

import {
  INVITATION_LINK_REJECTED,
  INVITATION_SIGN_IN_PATH,
  isInvitationToken,
} from 'common/auth/sign-in-link'
import type { Queryable } from 'shared/db/client'
import { consumeInvitationLink } from './invitation-link'
import { normalizeEmail, pendingInvitation } from './membership'

const rejectedLink = () =>
  APIError.from('BAD_REQUEST', {
    code: INVITATION_LINK_REJECTED,
    message:
      'This invitation link is no longer available. Try requesting a sign-in code.',
  })

export function invitationSignIn(db: Queryable) {
  return {
    id: 'invitation-sign-in',
    endpoints: {
      signInInvitation: createAuthEndpoint(
        INVITATION_SIGN_IN_PATH,
        { method: 'POST', requireHeaders: true, use: [formCsrfMiddleware] },
        async (ctx) => {
          const { email: suppliedEmail, token } = ctx.body ?? {}
          if (typeof suppliedEmail !== 'string' || !isInvitationToken(token))
            throw rejectedLink()

          const email = normalizeEmail(suppliedEmail)
          if (!email || email.includes('\0')) throw rejectedLink()
          const invitationId = await consumeInvitationLink(db, email, token)
          if (!invitationId) throw rejectedLink()

          const adapter = ctx.context.internalAdapter
          let user = (await adapter.findUserByEmail(email))?.user
          if (!user) {
            try {
              user = await adapter.createUser(
                { email, emailVerified: true, name: '' },
                { method: 'invitation-sign-in' }
              )
            } catch (error) {
              // Another link or an OTP can create the auth account concurrently.
              user = (await adapter.findUserByEmail(email))?.user
              if (!user) throw error
            }
          }
          if ((await pendingInvitation(db, email))?.id !== invitationId)
            throw rejectedLink()
          if (!user.emailVerified) {
            const verified = await revokeUnprovenAccountAccess(ctx, user.id)
            if (!verified) throw rejectedLink()
            user = verified
          }

          const session = await adapter.createSession(user.id)
          if (!session)
            throw new APIError('INTERNAL_SERVER_ERROR', {
              message:
                'Could not start your session. Request a sign-in code to try again.',
            })
          await setSessionCookie(ctx, { user, session })
          return ctx.json({ success: true })
        }
      ),
    },
  } satisfies BetterAuthPlugin
}
