import { useState } from 'react'
import {
  EllipsisVerticalIcon,
  EyeIcon,
  EyeSlashIcon,
  MinusCircleIcon,
  PlusCircleIcon,
} from '@heroicons/react/20/solid'
import { useRequestGeneration } from 'client-common/hooks/use-request-generation'
import { api } from 'web/lib/api/api'
import { Notification } from 'common/notification'
import { getNotificationPreference } from 'common/user-notification-preferences'
import { usePrivateUser, useUser } from 'web/hooks/use-user'
import { followMarket, unfollowMarket } from '../buttons/follow-market-button'
import DropdownMenu, { DropdownItem } from '../widgets/dropdown-menu'
import { Spacer } from '../layout/spacer'
import {
  changeSetting,
  getUsersSavedPreference,
  notificationIsNecessary,
} from '../notification-settings'

export default function NotificationDropdown(props: { notification: Notification }) {
  const { notification } = props
  const { items, check } = useNotificationFollowItem(notification)
  const notificationDropdownItems = items.concat(useNotificationPreferenceItem(notification))

  if (notificationDropdownItems.length > 0) {
    return (
      <div
        data-stop-notification-click
        onClickCapture={check}
        onKeyDownCapture={(event) => {
          if (['Enter', ' ', 'ArrowUp', 'ArrowDown'].includes(event.key)) check?.(event)
        }}
      >
        <DropdownMenu
          items={notificationDropdownItems}
          buttonClass="h-8 w-8 justify-center rounded-full hover:bg-canvas-0"
          buttonContent={
            <>
              <span className="sr-only">
                {' '}
                for{' '}
                {notification.sourceContractTitle ||
                  notification.sourceTitle ||
                  notification.sourceUserUsername}
              </span>
              <EllipsisVerticalIcon className="h-4 w-4" />
            </>
          }
          menuWidth="w-52"
        />
      </div>
    )
  }
  return <Spacer w={4} />
}

function useNotificationPreferenceItem(notification: Notification) {
  const privateUser = usePrivateUser()
  if (!privateUser) {
    return []
  }
  const reason = notification.reason
  const subType = getNotificationPreference(reason)
  if (!subType) {
    return []
  }
  const destinations = getUsersSavedPreference(subType, privateUser)

  const inAppEnabled = destinations.includes('browser')
  const emailEnabled = destinations.includes('email')

  const canBeTurnedOff = !notificationIsNecessary({
    setting: 'browser',
    subscriptionTypeKey: subType,
    emailEnabled: emailEnabled,
    newValue: !inAppEnabled,
    inAppEnabled: inAppEnabled,
  })

  if (canBeTurnedOff) {
    return [
      {
        name: inAppEnabled
          ? 'Turn off this type of notification'
          : 'Turn on this type of notification',
        icon: inAppEnabled ? (
          <MinusCircleIcon className="h-5 w-5" />
        ) : (
          <PlusCircleIcon className="h-5 w-5" />
        ),
        onClick: () =>
          changeSetting({
            setting: 'browser',
            newValue: !inAppEnabled,
            subscriptionTypeKey: subType,
          }),
      } as DropdownItem,
    ]
  } else return []
}

function useNotificationFollowItem(notification: Notification) {
  const sourceContractId = notification.sourceContractId
  const sourceContractSlug = notification.sourceContractSlug
  const [following, setFollowing] = useState<boolean>()
  const [failed, setFailed] = useState(false)
  const user = useUser()
  const generation = useRequestGeneration(JSON.stringify([sourceContractId, user?.id]))
  const items: DropdownItem[] = []
  if (!user || !sourceContractId || !sourceContractSlug) return { items }

  // Only request follow status when the menu button is activated. A page
  // can contain dozens of updates and a mention need not imply a follow.
  const check = async (event: React.SyntheticEvent) => {
    if (!(event.target instanceof Element) || !event.target.closest('button[aria-haspopup="menu"]'))
      return
    const current = ++generation.current
    setFollowing(undefined)
    setFailed(false)
    try {
      const result = await api('get-is-following-market', { contractId: sourceContractId })
      if (current === generation.current) setFollowing(result.following)
    } catch {
      if (current === generation.current) setFailed(true)
    }
  }
  items.push(
    following === undefined
      ? {
          name: failed ? 'Manage followed markets' : 'Checking follow status…',
          isLink: failed,
          linkProps: { href: '/?t=Following' },
        }
      : {
          name: following ? 'Unfollow market' : 'Follow market',
          icon: following ? <EyeSlashIcon className="h-5 w-5" /> : <EyeIcon className="h-5 w-5" />,
          onClick: async () => {
            const current = ++generation.current
            try {
              await (following ? unfollowMarket : followMarket)(
                sourceContractId,
                sourceContractSlug
              )
              if (current === generation.current) setFollowing(!following)
            } catch {
              // The shared follow actions already display an error.
            }
          },
        }
  )
  return { items, check }
}
