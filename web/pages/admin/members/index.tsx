import { adminOnly } from 'web/components/admin/admin-only'
import { AdminPage } from 'web/components/admin/admin-page'
import { MemberSearch } from 'web/components/admin/member-search'

export const getServerSideProps = adminOnly()

// Admin → Members: find a Member, then see and change everything about them
// on their page.
export default function AdminMembersPage() {
  return (
    <AdminPage
      title="Members"
      description="Find a member to see and change their details, balance, role and status."
      url="/admin/members"
      trackPageView="admin members page"
    >
      <p className="text-ink-700">
        Find a member to see their details, Balance, Invitation and role, and to change them.
      </p>
      <MemberSearch />
    </AdminPage>
  )
}
