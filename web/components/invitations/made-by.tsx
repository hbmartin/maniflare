import Link from 'next/link'

import { useDisplayUserById } from 'web/hooks/use-users'

/** "invited by @ann", linking to their profile, or nothing until known. */
export function MadeBy(props: { userId: string; verb: string }) {
  const { userId, verb } = props
  const user = useDisplayUserById(userId)
  if (!user) return null
  return (
    <>
      {verb} by{' '}
      <Link href={`/${user.username}`} className="hover:underline">
        @{user.username}
      </Link>
    </>
  )
}
