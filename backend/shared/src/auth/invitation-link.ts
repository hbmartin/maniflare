import { createHash } from 'node:crypto'

import {
  INVITATION_LINK_HOURS,
  invitationSignInLink,
} from 'common/auth/sign-in-link'
import type { Invitation } from 'common/invitation'
import { randomHex } from 'common/util/random'
import { HOUR_MS } from 'common/util/time'
import type { Queryable } from 'shared/db/client'
import { NOW_MS } from 'shared/db/sql'

const prefix = 'invitation-sign-in:'
const identifier = (token: string) =>
  prefix + createHash('sha256').update(token).digest('hex')

/** A credential is stored before the provider can deliver its email. */
export async function issueInvitationLink(
  db: Queryable,
  invitation: Pick<Invitation, 'id' | 'email'>,
  signInUrl: string,
  attempt: string
) {
  const token = randomHex(32)
  const url = invitationSignInLink(new URL(signInUrl).origin, {
    email: invitation.email,
    token,
  })
  const stored = await db.oneOrNone(
    `insert into auth_verification (id, identifier, value, expires_at)
     select $1, $2, id, ${NOW_MS} + $3 from invitations
     where id = $4 and delivery_attempt_token = $5
       and accepted_time is null and revoked_time is null
     returning id`,
    [
      prefix + attempt,
      identifier(token),
      INVITATION_LINK_HOURS * HOUR_MS,
      invitation.id,
      attempt,
    ]
  )
  return stored ? url : undefined
}

export function discardInvitationLink(db: Queryable, attempt: string) {
  return db.none('delete from auth_verification where id = $1', [
    prefix + attempt,
  ])
}

/** Only one concurrent request can claim a link, and only for its invitation. */
export async function consumeInvitationLink(
  db: Queryable,
  email: string,
  token: string
) {
  const consumed = await db.oneOrNone<{ invitationId: string }>(
    `delete from auth_verification
     where identifier = $1 and expires_at > ${NOW_MS}
       and exists (
         select 1 from invitations i
         where i.id = auth_verification.value and i.email = $2
           and i.accepted_time is null and i.revoked_time is null
       )
       and not exists (
         select 1 from auth_user a join users u on u.id = a.id where a.email = $2
       )
     returning value as "invitationId"`,
    [identifier(token), email]
  )
  return consumed?.invitationId
}
