import Link from 'next/link'

import { formatMoney } from 'common/util/format'
import { DateTime } from 'web/components/widgets/date-time'
import { Fact, MemberSection, type MemberInfo } from './member-details'

/** The Invitation the Member joined on: who made it, and what it gave them. */
export function MemberInvitation(props: { info: MemberInfo }) {
  const { invitation } = props.info
  return (
    <MemberSection title="Invitation">
      {invitation ? (
        <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-2">
          <Fact label="Invited by">
            {invitation.invitedBy ? (
              <Link
                href={`/admin/members/${invitation.invitedBy.id}`}
                className="text-primary-700 hover:underline"
                prefetch={false}
              >
                {invitation.invitedBy.username}
              </Link>
            ) : (
              'Made when the club was set up'
            )}{' '}
            <span className="text-ink-600">
              · <DateTime time={invitation.createdTime} focusable />
            </span>
          </Fact>
          <Fact label="Sent to">{invitation.email}</Fact>
          <Fact label="Starting mana">
            <span className="tabular-nums">{formatMoney(invitation.startingMana)}</span>
          </Fact>
          <Fact label="Role">
            {invitation.role === 'admin' ? 'Admin' : invitation.role === 'mod' ? 'Mod' : 'None'}
          </Fact>
          {invitation.acceptedTime && (
            <Fact label="Accepted">
              <DateTime time={invitation.acceptedTime} focusable />
            </Fact>
          )}
        </dl>
      ) : (
        <p className="text-ink-700">
          No Invitation on record: they joined before this club used Invitations.
        </p>
      )}
    </MemberSection>
  )
}
