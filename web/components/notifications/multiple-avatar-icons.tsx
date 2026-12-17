import { ReactNode } from 'react'
import { Notification } from 'common/notification'
import { sortBy } from 'lodash'
import { Col } from 'web/components/layout/col'
import { Avatar } from 'web/components/widgets/avatar'
import {
  AvatarNotificationIcon,
  NOTIFICATION_ICON_SIZE,
} from 'web/components/notifications/notification-helpers'

export function MultipleAvatarIcons(props: {
  notification: Notification
  symbol: ReactNode
  setOpen: (open: boolean) => void
}) {
  const { notification, symbol, setOpen } = props
  const relatedNotifications: Notification[] = sortBy(
    notification.data?.relatedNotifications ?? [notification],
    (n) => n.createdTime
  )

  const combineAvatars = (notifications: Notification[]) => {
    const totalAvatars = notifications.length
    const maxToShow = Math.min(totalAvatars, 3)
    const avatarsToCombine = notifications.slice(totalAvatars - maxToShow, totalAvatars)
    const max = avatarsToCombine.length
    const startLeft = -0.35 * (max - 1)
    return avatarsToCombine.map((n, index) => (
      <div
        key={index}
        className={'absolute'}
        style={
          index === 0
            ? {
                left: `${startLeft}rem`,
              }
            : {
                left: `${startLeft + index * 0.5}rem`,
              }
        }
      >
        <AvatarNotificationIcon notification={n} symbol={index === max - 1 ? symbol : null} />
      </div>
    ))
  }

  return (
    <div
      data-stop-notification-click
      role="button"
      tabIndex={relatedNotifications.length > 1 ? 0 : -1}
      onClick={(event) => {
        if (relatedNotifications.length === 1) return
        event.preventDefault()
        setOpen(true)
      }}
      onKeyDown={(event) => {
        if (relatedNotifications.length === 1) return
        if (event.key === 'Enter' || event.key === ' ') {
          event.preventDefault()
          setOpen(true)
        }
      }}
    >
      {relatedNotifications.length > 1 ? (
        <Col className={`pointer-events-none relative items-center justify-center`}>
          {/* placeholder avatar to set the proper size*/}
          <Avatar size={NOTIFICATION_ICON_SIZE} />
          {combineAvatars(relatedNotifications)}
        </Col>
      ) : (
        <AvatarNotificationIcon notification={notification} symbol={symbol} />
      )}
    </div>
  )
}
