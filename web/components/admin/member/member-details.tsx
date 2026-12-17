import Link from 'next/link'
import type { ReactNode } from 'react'

import type { APIResponse } from 'common/api/schema'
import { CopyId } from 'web/components/admin/copy-id'
import { SectionHeading } from 'web/components/layout/section-heading'
import { Avatar } from 'web/components/widgets/avatar'
import { DateTime } from 'web/components/widgets/date-time'

export type MemberInfo = APIResponse<'get-user-info'>

const LINK_CLASS = 'text-primary-700 inline-flex min-h-11 items-center hover:underline sm:min-h-0'

/** Who the Member is: their face, when they joined, their emails, and where to look next. */
export function MemberDetails(props: { info: MemberInfo }) {
  const { info } = props
  const { user, role, deactivatedTime } = info
  const emails = [
    ['Sign-in email', info.signInEmail],
    ...(info.email && info.email !== info.signInEmail ? [['Profile email', info.email]] : []),
    ...(info.oldEmail ? [['Earlier email', info.oldEmail]] : []),
  ] as const

  return (
    <section className="flex flex-col gap-4" aria-label="Details">
      <div className="flex items-center gap-4">
        <Avatar
          username={user.username}
          name={user.name}
          userId={user.id}
          avatarUrl={user.avatarUrl}
          size="lg"
          noLink
        />
        <div className="flex min-w-0 flex-col gap-1">
          <p className="text-ink-700">
            Joined <DateTime time={user.createdTime} focusable />
            {role && <> · {role === 'admin' ? 'Admin' : 'Mod'}</>}
          </p>
          <p>
            {deactivatedTime ? (
              <span className="font-semibold text-red-700 dark:text-red-400">
                Deactivated <DateTime time={deactivatedTime} focusable />
              </span>
            ) : (
              <span className="text-ink-700">Active</span>
            )}
            {user.isBannedFromPosting && (
              <span className="ml-2 font-semibold text-red-700 dark:text-red-400">
                · Banned from posting
              </span>
            )}
          </p>
        </div>
      </div>
      <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-2">
        {emails.map(([label, value]) => (
          <Fact key={label} label={label}>
            {value ?? <span className="text-ink-600">None</span>}
          </Fact>
        ))}
        <Fact label="Member ID">
          <CopyId id={user.id} label="Member ID" />
        </Fact>
      </dl>
      <nav aria-label="About this member" className="flex flex-wrap gap-x-6 gap-y-1">
        <Link href={`/${user.username}`} className={LINK_CLASS} prefetch={false}>
          Profile
        </Link>
        <Link href={`/admin/txns?member=${user.id}`} className={LINK_CLASS} prefetch={false}>
          Transactions
        </Link>
        <Link
          href={`/admin/analytics?user=${encodeURIComponent(user.id)}`}
          className={LINK_CLASS}
          prefetch={false}
        >
          Activity in Analytics
        </Link>
      </nav>
    </section>
  )
}

export function Fact(props: { label: string; children: ReactNode }) {
  return (
    <>
      <dt className="text-ink-600">{props.label}</dt>
      <dd className="min-w-0 wrap-anywhere">{props.children}</dd>
    </>
  )
}

/** One part of the Member page, under its heading. */
export function MemberSection(props: { title: string; children: ReactNode }) {
  return (
    <section className="flex flex-col gap-3">
      <SectionHeading>{props.title}</SectionHeading>
      {props.children}
    </section>
  )
}
