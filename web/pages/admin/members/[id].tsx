import { useState } from 'react'

import { useEvent } from 'client-common/hooks/use-event'
import { adminOnly } from 'web/components/admin/admin-only'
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
  const { user } = info
  const reload = useEvent(async () => {
    setInfo(await api('get-user-info', { userId: user.id }))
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
      <MemberDetails info={info} />
      <MemberBalance info={info} onChange={reload} />
      <MemberRole info={info} onChange={reload} />
      <MemberInvitation info={info} />
      <MemberProfileForm info={info} onChange={reload} />
      <MemberDeactivation info={info} onChange={reload} />
    </AdminPage>
  )
}
