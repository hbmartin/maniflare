import clsx from 'clsx'
import { Tooltip } from 'web/components/widgets/tooltip'
import ScalesIcon from 'web/lib/icons/scales-icon.svg'
import { Col } from 'web/components/layout/col'
import { User, UserBan, type UserRole } from 'common/user'
import { getActiveBlockingBans, getBanTypeDescription } from 'common/ban-utils'

// A role or kind of Member, in a neutral outline: what it means is in its tooltip.
function OutlineBadge(props: { label: string; tooltip: string }) {
  return (
    <Tooltip text={props.tooltip} placement="right">
      <span className="border-ink-300 text-ink-700 ml-1 whitespace-nowrap rounded-full border px-1.5 py-px text-xs font-medium">
        {props.label}
      </span>
    </Tooltip>
  )
}

// Works with full User or DisplayUser
// isBannedFromPosting is only true when ALL THREE ban types are permanently applied
// bans prop allows showing partial restrictions with details
type RestrictedBadgeUser = {
  isBannedFromPosting?: boolean
}

export function RestrictedBadge({ user, bans }: { user: RestrictedBadgeUser; bans?: UserBan[] }) {
  // Check for granular bans first (if provided)
  const activeBanTypes = bans ? getActiveBlockingBans(bans) : []
  const hasPartialBans = activeBanTypes.length > 0 && activeBanTypes.length < 3

  // Full permanent ban (all 3 types)
  if (user.isBannedFromPosting) {
    return (
      <Tooltip
        text="Permanently banned from posting, betting and market control"
        placement="bottom"
      >
        <span className="ml-1.5 rounded-full bg-red-100 px-2.5 py-0.5 text-xs font-medium text-red-800 dark:bg-red-700 dark:text-red-100">
          Banned
        </span>
      </Tooltip>
    )
  }

  // Partial restrictions (some but not all ban types, or temporary bans)
  if (hasPartialBans || (bans && activeBanTypes.length === 3)) {
    // Get detailed actions for each ban type and combine them into a unique list
    const allActions = activeBanTypes.flatMap((bt) => getBanTypeDescription(bt).split(', '))
    // Remove duplicates and join into a readable list
    const uniqueActions = [...new Set(allActions)]
    const tooltipText = `Restricted from: ${uniqueActions.join(', ')}`

    return (
      <Tooltip text={tooltipText} placement="bottom">
        <span className="ml-1.5 rounded-full bg-yellow-100 px-2.5 py-0.5 text-xs font-medium text-yellow-800 dark:bg-yellow-700 dark:text-yellow-100">
          Restricted
        </span>
      </Tooltip>
    )
  }

  return null
}

export function UserBadge(props: { isBot?: boolean; role?: UserRole; marketCreator?: boolean }) {
  const { isBot, role, marketCreator } = props

  return (
    <>
      {isBot && <OutlineBadge label="Bot" tooltip="Bets by script, through the API" />}
      {role === 'admin' && (
        <OutlineBadge label="Admin" tooltip="Runs this Club: invitations, roles and settings" />
      )}
      {role === 'mod' && (
        <OutlineBadge label="Mod" tooltip="Keeps markets and comments in good order" />
      )}
      {marketCreator && (
        <Tooltip text="Created this market" placement="right">
          <ScalesIcon className="text-ink-500 h-4 w-4" aria-label="Market creator" />
        </Tooltip>
      )}
    </>
  )
}

export const ProfileUsername = (props: {
  user: User
  followsYou?: boolean
  className?: string
  bans?: UserBan[]
}) => {
  const { user, followsYou, className, bans } = props
  // Check for any active bans - use granular bans if available, else fall back to legacy field
  const activeBanTypes = bans ? getActiveBlockingBans(bans) : []
  const hasAnyBan = activeBanTypes.length > 0 || !!user.isBannedFromPosting

  return (
    <Col>
      <div className={'inline-flex flex-row items-center gap-1 pt-1'}>
        <span className={clsx('break-anywhere', className)}>@{user.username}</span>
        <UserBadge isBot={user.isBot} role={user.role} />
        {user.userDeleted ? (
          <span className="ml-1.5 rounded-full bg-yellow-100 px-2.5 py-0.5 text-center text-xs font-medium text-yellow-800 dark:bg-yellow-700 dark:text-yellow-100">
            Deleted
          </span>
        ) : hasAnyBan ? (
          <RestrictedBadge user={user} bans={bans} />
        ) : null}
      </div>
      {followsYou && (
        <span
          className={
            'border-ink-300 text-ink-700 w-fit self-center whitespace-nowrap rounded-full border px-1.5 py-px text-xs font-medium'
          }
        >
          Follows you
        </span>
      )}
    </Col>
  )
}
