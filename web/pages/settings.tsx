import { Page } from 'web/components/layout/page'
import { PageHeader } from 'web/components/layout/page-header'
import { NoSEO } from 'web/components/NoSEO'
import { ProfileAccount } from 'web/components/profile/profile-account'
import { withServerApi } from 'web/lib/api/server-api'

export const getServerSideProps = withServerApi(async (_ctx, api) => {
  await api('me', {})
  return { props: {} }
})

export default function SettingsPage() {
  return (
    <Page trackPageView="settings page">
      <NoSEO />
      <div className="w-full px-4">
        <PageHeader>Settings</PageHeader>
        <ProfileAccount />
      </div>
    </Page>
  )
}
