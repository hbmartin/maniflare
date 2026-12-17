import { useState } from 'react'

import { useEvent } from 'client-common/hooks/use-event'
import { adminOnly } from 'web/components/admin/admin-only'
import { Button } from 'web/components/buttons/button'
import { AdminPage } from 'web/components/admin/admin-page'
import { MemberBalance } from 'web/components/admin/member/member-balance'
import { MemberDeactivation } from 'web/components/admin/member/member-deactivation'
import { MemberDetails, type MemberInfo } from 'web/components/admin/member/member-details'
import { MemberInvitation } from 'web/components/admin/member/member-invitation'
import { MemberProfileForm } from 'web/components/admin/member/member-profile-form'
import { MemberRole } from 'web/components/admin/member/member-role'
import { api } from 'web/lib/api/api'

export const getServerSideProps = adminOnly<{ info: MemberInfo }>(async (ctx, api) => {
  const userId = String(ctx.params?.id ?? '')
  return { props: { info: await api('get-user-info', { userId }) } }
})

// One Member, for an Admin: details, Balance, Invitation, role, profile and
// Deactivation, each changed in place. A new Member starts a new page.
export default function AdminMemberPage(props: { info: MemberInfo }) {
  return <MemberPage key={props.info.user.id} initial={props.info} />
}

function MemberPage(props: { initial: MemberInfo }) {
  const [info, setInfo] = useState(props.initial)
  const [stale, setStale] = useState(false)
  const [reloading, setReloading] = useState(false)
  const { user } = info
  // After a change, read the Member again. It never throws: a change that
  // went through stays reported as done, and a failed read says so here,
  // with its own Try again, so nobody repeats a grant to see the Balance.
  const reload = useEvent(async () => {
    setReloading(true)
    try {
      setInfo(await api('get-user-info', { userId: user.id }))
      setStale(false)
    } catch (e) {
      console.error('Could not read the member again', e)
      setStale(true)
    } finally {
      setReloading(false)
    }
  })

  return (
    <AdminPage
      title={user.username}
      description="A member's details, balance, Invitation, role and status."
      url={`/admin/members/${user.id}`}
      trackPageView="admin member page"
      crumbs={[{ label: 'Members', href: '/admin/members' }]}
      className="gap-8"
    >
      {stale && (
        <div
          role="alert"
          className="border-ink-300 bg-canvas-50 flex flex-wrap items-center gap-3 rounded-lg border p-3"
        >
          <p className="text-ink-800 min-w-0 flex-1">
            Couldn’t refresh this member, so some figures may be out of date. Your change went
            through.
          </p>
          <Button color="gray-outline" size="sm" loading={reloading} onClick={() => void reload()}>
            Try again
          </Button>
        </div>
      )}
      <MemberDetails info={info} />
      <MemberBalance info={info} onChange={reload} />
      <MemberRole info={info} onChange={reload} />
      <MemberInvitation info={info} />
      <MemberProfileForm info={info} onChange={reload} />
      <MemberDeactivation info={info} onChange={reload} />
    </AdminPage>
  )
}
