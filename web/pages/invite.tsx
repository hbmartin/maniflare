import { useState } from 'react'

import type { APIResponse } from 'common/api/schema'
import { inviteModeFor } from 'common/invitation'
import type { User } from 'common/user'
import { InviteForm } from 'web/components/invitations/invite-form'
import { MyInvitations } from 'web/components/invitations/my-invitations'
import { Col } from 'web/components/layout/col'
import { Page } from 'web/components/layout/page'
import { NoSEO } from 'web/components/NoSEO'
import { Subtitle } from 'web/components/widgets/subtitle'
import { Title } from 'web/components/widgets/title'
import { api } from 'web/lib/api/api'
import { withServerApi } from 'web/lib/api/server-api'

// Inviting people, as the Admins' Invitation policy allows: directly, by
// Nomination, or not at all for a User when only Admins invite. Mods and
// Admins invite under every policy.

type Mine = APIResponse<'my-invitations'>

export const getServerSideProps = withServerApi(async (_ctx, api) => {
  const [user, mine] = await Promise.all([
    api('me', {}),
    api('my-invitations', {}),
  ])
  return { props: { user, mine } }
})

export default function InvitePage(props: { user: User; mine: Mine }) {
  const { user } = props
  const [mine, setMine] = useState(props.mine)
  const refresh = async () => setMine(await api('my-invitations', {}))
  const mode = inviteModeFor(user.role, mine.settings.policy)

  return (
    <Page trackPageView={'invite page'}>
      <NoSEO />
      <Col className="mx-auto w-full max-w-3xl gap-6 px-4">
        <Title>Invite people</Title>
        {mode ? (
          <InviteForm
            mode={mode}
            startingMana={mine.settings.startingMana}
            onInvited={refresh}
          />
        ) : (
          <p className="text-ink-600">
            Only Admins invite people here. Ask one of them to invite someone
            you know.
          </p>
        )}
        {(mode ||
          mine.invitations.length > 0 ||
          mine.nominations.length > 0) && (
          <Col>
            <Subtitle>Your invitations</Subtitle>
            <MyInvitations
              invitations={mine.invitations}
              nominations={mine.nominations}
              onChange={refresh}
            />
          </Col>
        )}
      </Col>
    </Page>
  )
}
