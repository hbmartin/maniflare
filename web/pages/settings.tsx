import dynamic from 'next/dynamic'
import Link from 'next/link'
import { useRouter } from 'next/router'
import type { ReactNode } from 'react'

import type { User } from 'common/user'
import { Button } from 'web/components/buttons/button'
import { BirthdaySetting, SoundsSetting } from 'web/components/club-style/club-settings'
import { Page } from 'web/components/layout/page'
import { PageHeader } from 'web/components/layout/page-header'
import { SectionHeading } from 'web/components/layout/section-heading'
import { DeleteYourselfButton } from 'web/components/profile/delete-yourself'
import { EditProfile } from 'web/components/profile/edit-profile'
import { BetWarningsSetting, MarkSelfAsBotButton } from 'web/components/profile/settings'
import { inviteEntry } from 'web/components/settings/invite-entry'
import { SEO } from 'web/components/SEO'
import { ThemeSelect } from 'web/components/widgets/theme-select'
import { TimezoneSelect } from 'web/components/widgets/timezone-select'
import { usePrivateUser, useUser } from 'web/hooks/use-user'
import { withServerApi } from 'web/lib/api/server-api'
import { signOut } from 'web/lib/auth/client'
import { withTracking } from 'web/lib/service/analytics'

// Below the first screen, and read in the browser: the notification list
// (the same one Inbox settings shows) and the API keys.
const NotificationSettings = dynamic(
  () => import('web/components/notification-settings').then((m) => m.NotificationSettings),
  { ssr: false, loading: () => <p role="status">Loading notification settings…</p> }
)
const ApiKeys = dynamic(() => import('web/components/profile/api-keys').then((m) => m.ApiKeys), {
  ssr: false,
  loading: () => <p role="status">Loading your keys…</p>,
})

type Props = {
  user: User
  email: string | null
  invite: ReturnType<typeof inviteEntry>
}

export const getServerSideProps = withServerApi<Props>(async (_ctx, api) => {
  const [user, privateUser, mine] = await Promise.all([
    api('me', {}),
    api('me/private', {}),
    api('my-invitations', {}),
  ])
  return {
    props: { user, email: privateUser.email ?? null, invite: inviteEntry(user, mine) },
  }
})

export default function SettingsPage(props: Props) {
  const { email, invite } = props
  const user = useUser() ?? props.user
  const privateUser = usePrivateUser()
  const router = useRouter()
  const section = typeof router.query.section === 'string' ? router.query.section : undefined

  return (
    <Page trackPageView="settings page" className="px-4 pb-10 lg:px-8">
      <SEO
        title="Settings"
        description="Your profile, sign-in email, timezone, theme and notifications."
        url="/settings"
      />
      <PageHeader title="Settings" />
      <div className="flex max-w-2xl flex-col gap-8">
        <Section id="profile" title="Profile">
          <EditProfile user={user} />
          <BirthdaySetting user={user} />
        </Section>

        <Section id="email" title="Sign-in email">
          <p className="text-ink-1000 font-semibold wrap-anywhere">{email ?? 'No email on file'}</p>
          <p className="text-ink-600 text-sm">
            You sign in with a code sent here. Ask an Admin if it needs to change.
          </p>
        </Section>

        <Section id="display" title="Timezone and theme">
          <div className="flex max-w-sm flex-col gap-3">
            <TimezoneSelect />
            <ThemeSelect />
          </div>
        </Section>

        <Section id="betting" title="Betting">
          <BetWarningsSetting user={user} />
          <SoundsSetting />
        </Section>

        <Section id="notifications" title="Notifications">
          {privateUser ? (
            <NotificationSettings navigateToSection={section} privateUser={privateUser} />
          ) : (
            <p role="status">Loading notification settings…</p>
          )}
        </Section>

        {invite && (
          <Section id="invite" title={invite === 'nominate' ? 'Nominate someone' : 'Invite'}>
            <p className="text-ink-700">
              {invite === 'invite'
                ? 'Invite someone you know to join the club.'
                : invite === 'nominate'
                  ? 'Ask an Admin to invite someone you know.'
                  : 'See the invitations and nominations you’ve sent.'}
            </p>
            <Link
              href="/me/invitations"
              className="text-primary-700 inline-flex min-h-11 w-fit items-center font-semibold hover:underline"
            >
              {invite === 'invite'
                ? 'Invite someone'
                : invite === 'nominate'
                  ? 'Nominate someone'
                  : 'Your invitations'}
            </Link>
          </Section>
        )}

        <Section id="api-keys" title="Personal API key">
          <p className="text-ink-600 text-sm">
            For scripts and bots that bet as you. Keep keys private: anyone with one can act as you.
          </p>
          <ApiKeys />
        </Section>

        <Section id="sign-out" title="Sign out">
          <Button
            color="gray-outline"
            className="w-fit"
            onClick={withTracking(signOut, 'sign out')}
          >
            Sign out
          </Button>
        </Section>

        <Section id="membership" title="Bot or deactivation">
          {!user.isBot && (
            <div className="flex flex-col items-start gap-1">
              <p className="text-ink-600 text-sm">
                For a Member run by a program, such as a betting bot. Only a Mod can undo it.
              </p>
              <MarkSelfAsBotButton user={user} />
            </div>
          )}
          <div className="flex flex-col items-start gap-1">
            <p className="text-ink-600 text-sm">
              Deactivating stops you signing in. Your markets, bets and comments stay.
            </p>
            <DeleteYourselfButton username={user.username} />
          </div>
        </Section>
      </div>
    </Page>
  )
}

function Section(props: { id: string; title: string; children: ReactNode }) {
  const { id, title, children } = props
  return (
    <section
      id={id}
      aria-labelledby={id + '-heading'}
      className="border-ink-200 flex scroll-mt-[calc(var(--sticky-top)+1rem)] flex-col gap-3 border-t pt-5"
    >
      <SectionHeading id={id + '-heading'}>{title}</SectionHeading>
      {children}
    </section>
  )
}
