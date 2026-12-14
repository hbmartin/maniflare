import { withServerApi } from 'web/lib/api/server-api'

// /me is the signed-in User's own profile, with the same query.
export const getServerSideProps = withServerApi(async (ctx, api) => {
  const { username } = await api('me', {})
  const query = new URLSearchParams()
  for (const [key, value] of Object.entries(ctx.query)) {
    // Next adds this flag when the profile shortcut is opened via client navigation.
    if (key === 'username' || key === '__nextDataReq' || value === undefined) continue
    for (const v of Array.isArray(value) ? value : [value]) query.append(key, v)
  }
  const qs = query.toString()
  return {
    redirect: {
      destination: `/${username}${qs ? `?${qs}` : ''}`,
      permanent: false,
    },
  }
})

export default function MePage() {
  return null
}
