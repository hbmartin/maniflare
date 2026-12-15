import type { ReactNode } from 'react'

import { Button } from 'web/components/buttons/button'
import { useIsAuthorized, usePrivateUser, usePrivateUserLoadFailed } from 'web/hooks/use-user'

export function HomeQuestions(props: { children: ReactNode; hasServerResults?: boolean }) {
  const isAuthorized = useIsAuthorized() === true
  const privateUser = usePrivateUser()
  const profileLoadFailed = usePrivateUserLoadFailed()

  if (profileLoadFailed)
    return (
      <div className="flex items-center gap-3 p-3">
        <p role="status">Could not load your questions.</p>
        <Button color="gray-outline" onClick={() => window.location.reload()}>
          Reload
        </Button>
      </div>
    )

  if (isAuthorized && (privateUser || props.hasServerResults)) return <>{props.children}</>
  return (
    <p role="status" className="text-ink-500 p-3">
      Loading questions…
    </p>
  )
}
