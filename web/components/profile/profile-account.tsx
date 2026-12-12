import Link from 'next/link'

import { Button, buttonClass } from 'web/components/buttons/button'
import { Col } from 'web/components/layout/col'
import { ThemeSelect } from 'web/components/widgets/theme-select'
import { signOut } from 'web/lib/auth/client'
import { withTracking } from 'web/lib/service/analytics'

export function ProfileAccount() {
  return (
    <Col className="mt-4 max-w-xs items-start gap-4">
      <Link href="/explore" className={buttonClass('sm', 'gray-outline')}>
        Explore
      </Link>
      <ThemeSelect />
      <Button
        size="sm"
        color="gray-outline"
        onClick={withTracking(signOut, 'sign out')}
      >
        Sign out
      </Button>
    </Col>
  )
}
