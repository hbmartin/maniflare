import type { GetServerSidePropsContext, GetServerSidePropsResult } from 'next'

import type { FullUser } from 'common/api/user-types'
import type { ApiCaller } from 'common/util/api'
import { withServerApi } from 'web/lib/api/server-api'

/**
 * The getServerSideProps of an Admin page. For anyone who isn't an Admin the
 * page isn't there: they get the 404. An Admin's page gets `auth`, so it
 * renders as them from the first paint, and whatever `load` adds.
 */
export function adminOnly<P extends Record<string, unknown> = Record<string, never>>(
  load?: (
    ctx: GetServerSidePropsContext,
    api: ApiCaller,
    admin: FullUser
  ) => Promise<GetServerSidePropsResult<P>>
) {
  return withServerApi<P & { auth: FullUser }>(async (ctx, api) => {
    const admin = await api('me', {})
    if (admin.role !== 'admin') return { notFound: true }
    if (!load) return { props: { auth: admin } as P & { auth: FullUser } }
    const result = await load(ctx, api, admin)
    if (!('props' in result)) return result
    return { ...result, props: { ...(await result.props), auth: admin } }
  })
}
