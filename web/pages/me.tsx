import { profileQuery, profileTabTarget } from 'web/components/profile/profile-tabs'
import { withServerApi } from 'web/lib/api/server-api'

// /me is the signed-in User's own profile, with the same query. A tab that
// moved off profiles goes straight to its page (profile-tabs.ts).
export const getServerSideProps = withServerApi(async (ctx, api) => {
  const { username } = await api('me', {})
  const tab = typeof ctx.query.tab === 'string' ? ctx.query.tab : undefined
  const target = profileTabTarget(tab, true)
  return {
    redirect: {
      destination:
        'path' in target
          ? target.path
          : `/${username}${profileQuery(ctx.query, 'tab' in target ? target.tab : tab)}`,
      permanent: false,
    },
  }
})

export default function MePage() {
  return null
}
