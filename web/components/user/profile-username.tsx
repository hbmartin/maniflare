import clsx from 'clsx'
import { Tooltip } from 'web/components/widgets/tooltip'
import { ShieldCheckIcon } from '@heroicons/react/outline'
import { DAY_MS } from 'common/util/time'
import ScalesIcon from 'web/lib/icons/scales-icon.svg'
import Foldy from 'web/public/logo.svg'
import { Col } from 'web/components/layout/col'
import { User, UserBan, type UserRole } from 'common/user'
import { LuSprout } from 'react-icons/lu'
import { getActiveBlockingBans, getBanTypeDescription } from 'common/ban-utils'

export const isFresh = (createdTime: number) => createdTime > Date.now() - DAY_MS * 14

function BotBadge() {
  return (
    <span className="bg-ink-100 text-ink-800 ml-1.5 whitespace-nowrap rounded-full px-2.5 py-0.5 text-xs font-medium">
      Bot
    </span>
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
        text="Permanently banned from posting, trading, and market control"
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

export function UserBadge(props: {
  isBot?: boolean
  role?: UserRole
  fresh?: boolean
  marketCreator?: boolean
}) {
  const { isBot, role, fresh, marketCreator } = props

  const badges = []
  if (isBot) {
    badges.push(<BotBadge key="bot" />)
  }
  if (role === 'admin') {
    badges.push(<CoreBadge key="core" />)
  }
  if (role === 'mod') {
    badges.push(<ModBadge key="mod" />)
  }
  if (fresh) {
    badges.push(<FreshBadge key="fresh" />)
  }
  if (marketCreator) {
    badges.push(<MarketCreatorBadge key="creator" />)
  }
  return <>{badges}</>
}

// Show a special checkmark next to Core team members
function CoreBadge() {
  return (
    <Tooltip text="Admin" placement="right">
      <Foldy
        className="stoke-indigo-700 h-4 w-4 stroke-1 hover:rotate-12 dark:stroke-indigo-300"
        aria-hidden
      />
    </Tooltip>
  )
}

// Show a normal checkmark next to our mods
function ModBadge() {
  return (
    <Tooltip text="Moderator" placement="right">
      <ShieldCheckIcon
        className="h-4 w-4 text-purple-700 dark:text-purple-400"
        aria-hidden="true"
      />
    </Tooltip>
  )
}

// Show a fresh badge next to new users
function FreshBadge() {
  return (
    <Tooltip text="I'm new here!" placement="right">
      <LuSprout className="h-4 w-4 text-green-500" aria-hidden="true" />
    </Tooltip>
  )
}

function MarketCreatorBadge() {
  return (
    <Tooltip text="Question Creator" placement="right">
      <ScalesIcon className="h-4 w-4 text-amber-400" aria-hidden="true" />
    </Tooltip>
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
        {
          <UserBadge
            isBot={user.isBot}
            role={user.role}
            fresh={user.createdTime ? isFresh(user.createdTime) : false}
          />
        }
        {user.userDeleted ? (
          <span className="ml-1.5 rounded-full bg-yellow-100 px-2.5 py-0.5 text-center text-xs font-medium text-yellow-800 dark:bg-yellow-700 dark:text-yellow-100">
            Deleted account
          </span>
        ) : hasAnyBan ? (
          <RestrictedBadge user={user} bans={bans} />
        ) : null}
      </div>
      {followsYou && (
        <span className={'bg-ink-200 w-fit self-center rounded-md p-0.5 px-1 text-xs'}>
          Follows you
        </span>
      )}
    </Col>
  )
}
