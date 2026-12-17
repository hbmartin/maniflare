import { useEffect, useRef, useState } from 'react'

import { useEvent } from 'client-common/hooks/use-event'

import type { APIResponse } from 'common/api/schema'
import { inviteModeFor } from 'common/invitation'
import type { User } from 'common/user'
import { InviteForm } from 'web/components/invitations/invite-form'
import { MyInvitations } from 'web/components/invitations/my-invitations'
import { Col } from 'web/components/layout/col'
import { Page } from 'web/components/layout/page'
import { PageHeader } from 'web/components/layout/page-header'
import { SectionHeading } from 'web/components/layout/section-heading'
import { SEO } from 'web/components/SEO'
import { api } from 'web/lib/api/api'
import { withServerApi } from 'web/lib/api/server-api'

// Inviting people, as the Admins' Invitation policy allows: directly, by
// Nomination, or not at all for a User when only Admins invite. Mods and
// Admins invite under every policy.

type Mine = APIResponse<'my-invitations'>

export const getServerSideProps = withServerApi(async (_ctx, api) => {
  const [user, mine] = await Promise.all([api('me', {}), api('my-invitations', {})])
  return { props: { user, mine } }
})

export default function MyInvitationsPage(props: { user: User; mine: Mine }) {
  const [user, setUser] = useState(props.user)
  const [mine, setMine] = useState(props.mine)
  const [email, setEmail] = useState('')
  const [loadError, setLoadError] = useState(false)
  const lastRequest = useRef(0)
  const refresh = useEvent(async () => {
    const request = ++lastRequest.current
    try {
      const [user, mine] = await Promise.all([api('me', {}), api('my-invitations', {})])
      if (request !== lastRequest.current) return
      setUser(user)
      setMine(mine)
      setLoadError(false)
    } catch {
      if (request === lastRequest.current) setLoadError(true)
    }
  })

  useEffect(() => {
    ++lastRequest.current
    setUser(props.user)
    setMine(props.mine)
    setLoadError(false)
  }, [props.user, props.mine])

  useEffect(() => {
    const onVisibilityChange = () => {
      if (!document.hidden) void refresh()
    }
    document.addEventListener('visibilitychange', onVisibilityChange)
    return () => {
      document.removeEventListener('visibilitychange', onVisibilityChange)
      ++lastRequest.current
    }
  }, [refresh])

  const mode = inviteModeFor(user.role, mine.settings.policy)
  return (
    <Page trackPageView={'invite page'}>
      <SEO
        title="Invite"
        description="Invite someone you know to the club, and see who has joined."
        url="/me/invitations"
      />
      <div className="px-4 pb-10 lg:px-8">
        <PageHeader title="Invite" />
        <Col className="gap-6">
          {mode ? (
            <InviteForm
              mode={mode}
              startingMana={mine.settings.startingMana}
              email={email}
              onEmailChange={setEmail}
              onInvited={refresh}
              onModeChange={refresh}
            />
          ) : (
            <p className="text-ink-600">
              Only Admins invite people here. Ask one of them to invite someone you know.
            </p>
          )}
          {loadError && (
            <p role="status" className="text-ink-600">
              Could not refresh invitations.{' '}
              <button type="button" className="min-h-11 underline" onClick={refresh}>
                Try again
              </button>
            </p>
          )}
          <section aria-labelledby="your-invitations">
            <SectionHeading id="your-invitations">Your invitations</SectionHeading>
            <MyInvitations
              invitations={mine.invitations}
              nominations={mine.nominations}
              canResend={mode != null}
              onChange={refresh}
            />
          </section>
        </Col>
      </div>
    </Page>
  )
}
