import clsx from 'clsx'
import { getSourceUrl, Notification } from 'common/notification'
import Link from 'next/link'
import { ComponentType, KeyboardEvent, MouseEvent, ReactNode, useContext } from 'react'
import { RelativeTimestamp } from 'web/components/relative-timestamp'
import { Col } from 'web/components/layout/col'
import { Avatar } from 'web/components/widgets/avatar'
import { Linkify } from 'web/components/widgets/linkify'
import { track } from 'web/lib/service/analytics'
import { Row } from '../layout/row'
import { truncateText } from '../widgets/truncate'
import NotificationDropdown from './notification-dropdown'
import { XCircleIcon } from '@heroicons/react/20/solid'
import { UserLink } from '../widgets/user-link'
import { UserHovercard } from '../user/user-hovercard'
import { Button } from '../buttons/button'
import { MarkNotificationSeenContext } from './mark-notification-seen'

function getHighlightClass(highlight: boolean) {
  return highlight ? 'text-ink-1000 bg-primary-50' : 'text-ink-700'
}
export const NUM_SUMMARY_LINES = 3

export const NOTIFICATION_ICON_SIZE = 'md'

const INTERACTIVE_NOTIFICATION_CHILD_SELECTOR =
  'a, button, input, textarea, select, summary, [role="button"], [role="link"], [data-stop-notification-click]'

const getInteractiveChild = (event: MouseEvent | KeyboardEvent) => {
  const target = event.target
  if (!(target instanceof Element)) return null
  const interactive = target.closest(INTERACTIVE_NOTIFICATION_CHILD_SELECTOR)
  // If the notification row itself is the closest interactive element (e.g.
  // role="button" for modal-style notifications), that is the row action, not
  // a nested control that should suppress the row action.
  if (!interactive || interactive === event.currentTarget) return null
  return event.currentTarget.contains(interactive) ? interactive : null
}

const isFromInteractiveChild = (event: MouseEvent | KeyboardEvent) => !!getInteractiveChild(event)

const isFromNestedLink = (event: MouseEvent) => {
  const interactive = getInteractiveChild(event)
  return !!interactive?.matches('a[href]')
}

// TODO: fix badges (id based)
export function NotificationUserLink(props: {
  userId?: string
  name?: string
  username?: string
  className?: string
  hideBadge?: boolean
}) {
  const { userId, name, username, className, hideBadge } = props
  return (
    <UserHovercard userId={userId ?? ''}>
      <UserLink
        user={{ id: userId || '', name: name || '', username: username || '' }}
        className={clsx(className ?? 'hover:text-primary-500 relative shrink-0')}
        hideBadge={hideBadge}
      />
    </UserHovercard>
  )
}

export function PrimaryNotificationLink(props: {
  text: string | undefined
  truncatedLength?: 'sm' | 'md' | 'lg' | 'xl' | 'none'
}) {
  const { text, truncatedLength } = props
  if (!text) {
    return <></>
  }
  // Defensive: ensure text is a string (handles cases where an object was incorrectly stored)
  let textString: string
  if (typeof text === 'string') {
    textString = text
  } else if (typeof text === 'object' && text !== null) {
    // Try to extract a meaningful string from common object shapes
    const obj = text as Record<string, unknown>
    textString =
      typeof obj.question === 'string'
        ? obj.question
        : typeof obj.title === 'string'
          ? obj.title
          : typeof obj.text === 'string'
            ? obj.text
            : JSON.stringify(text)
  } else {
    textString = String(text)
  }
  return (
    <span className="hover:text-primary-500 font-semibold transition-colors">
      {truncatedLength ? truncateText(textString, truncatedLength ?? 'xl') : textString}
    </span>
  )
}

export function QuestionOrGroupLink(props: {
  notification: Notification
  truncatedLength?: 'sm' | 'md' | 'lg' | 'xl' | 'none'
  ignoreClick?: boolean
}) {
  const { notification, ignoreClick, truncatedLength } = props
  const {
    sourceType,
    sourceContractTitle,
    sourceContractCreatorUsername,
    sourceContractSlug,
    sourceSlug,
    sourceTitle,
  } = notification

  let title = sourceContractTitle || sourceTitle
  if (truncatedLength) {
    title = truncateText(title, truncatedLength)
  }

  if (ignoreClick || !getSourceUrl(notification))
    return <span className={'font-bold '}>{title}</span>
  return (
    <Link
      className={'hover:text-primary-500 relative font-semibold'}
      href={getSourceUrl(notification).split('#')[0]}
      onClick={(e) => {
        e.stopPropagation()
        track('Notification Clicked', {
          type: 'question title',
          sourceType,
          sourceContractTitle,
          sourceContractCreatorUsername,
          sourceContractSlug,
          sourceSlug,
          sourceTitle,
        })
      }}
    >
      {title}
    </Link>
  )
}

export function NotificationTextLabel(props: { notification: Notification; className?: string }) {
  const { className, notification } = props
  const { sourceText, reasonText } = notification
  const defaultText = sourceText ?? reasonText ?? ''
  return (
    <div className={className ? className : 'line-clamp-4 whitespace-pre-line'}>
      <Linkify text={defaultText} />
    </div>
  )
}

export function AvatarNotificationIcon(props: { notification: Notification; symbol: ReactNode }) {
  const { notification, symbol } = props
  const { sourceUserAvatarUrl, sourceUserUsername, sourceUserName, sourceUserId } = notification
  const icon = (
    <>
      <Avatar
        username={sourceUserUsername}
        name={sourceUserName}
        userId={sourceUserId}
        avatarUrl={sourceUserAvatarUrl}
        size={NOTIFICATION_ICON_SIZE}
        noLink
      />
      {symbol && <div className="absolute -bottom-1 -right-1">{symbol}</div>}
    </>
  )
  return (
    <div className="relative">
      {sourceUserUsername ? (
        <Link href={`/${sourceUserUsername}`} onClick={(e) => e.stopPropagation()}>
          {icon}
        </Link>
      ) : (
        icon
      )}
    </div>
  )
}

// The small badge on a notification's avatar that says what happened.
export function NotificationSymbol(props: { icon: ComponentType<{ className?: string }> }) {
  const { icon: Icon } = props
  return (
    <span className="bg-canvas-0 text-ink-700 ring-canvas-0 flex h-5 w-5 items-center justify-center rounded-full shadow-sm ring-2">
      <Icon className="h-3.5 w-3.5" aria-hidden />
    </span>
  )
}

// A notification's icon where there's no Member to show.
export function NotificationIcon(props: { symbol: ReactNode; className?: string }) {
  const { symbol, className } = props
  return (
    <Col
      className={clsx(
        'bg-ink-100 text-ink-700 h-10 w-10 items-center justify-center rounded-full',
        className
      )}
    >
      {symbol}
    </Col>
  )
}

export function NotificationIconGlyph(props: { icon: ComponentType<{ className?: string }> }) {
  const { icon: Icon } = props
  return <Icon className="h-5 w-5" aria-hidden />
}

// the primary skeleton for notifications
export function NotificationFrame(props: {
  notification: Notification
  highlighted: boolean
  children: React.ReactNode
  icon: ReactNode
  link?: string
  onClick?: () => void
  subtitle?: string | ReactNode
  isChildOfGroup?: boolean
  customBackground?: ReactNode
  isPinned?: boolean
  onDismiss?: () => void
}) {
  const {
    notification,
    highlighted,
    children,
    icon,
    subtitle,
    onClick,
    link,
    customBackground,
    isPinned,
    onDismiss,
  } = props
  const markSeen = useContext(MarkNotificationSeenContext)

  const handleFrameClickCapture = (event: MouseEvent<HTMLDivElement>) => {
    // Both the overlay and links within the row mark it seen before navigation.
    if (event.button === 0 && isFromNestedLink(event)) markSeen?.(notification)
  }

  const handleFrameAuxClickCapture = (event: MouseEvent<HTMLDivElement>) => {
    if (event.button === 1 && isFromNestedLink(event)) markSeen?.(notification)
  }

  const handleActionClick = (event: MouseEvent<HTMLDivElement>) => {
    // Nested links/buttons inside notification copy should win over modal-style
    // notification actions.
    if (event.button !== 0 || isFromInteractiveChild(event)) return

    markSeen?.(notification)
    onClick?.()
  }

  const handleActionKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    if (event.key !== 'Enter' && event.key !== ' ') return
    if (isFromInteractiveChild(event)) return

    event.preventDefault()
    markSeen?.(notification)
    onClick?.()
  }

  const frameObject = (
    <Row className="min-w-0 text-sm md:text-base">
      <Row className="w-full items-start gap-3">
        <Col className="relative h-full w-10 items-center">{icon}</Col>
        <Col className="min-w-0 flex-1">
          <span>{children}</span>
          <div className="mt-1 line-clamp-3 text-xs md:text-sm">{subtitle}</div>
        </Col>

        <Col className="h-full items-end justify-between gap-1">
          <Row className="mt-1 items-center justify-end gap-1">
            {highlighted && (
              <span className="bg-primary-600 h-2 w-2 rounded-full">
                <span className="sr-only">Unread</span>
              </span>
            )}
            <RelativeTimestamp
              time={notification.createdTime}
              className={clsx('text-xs', highlighted ? 'text-primary-600' : 'text-ink-700')}
            />
            <NotificationDropdown notification={notification} />
          </Row>
          {isPinned && onDismiss && (
            <Button
              color="gray-white"
              aria-label="Dismiss pinned update"
              onClick={(e) => {
                e.preventDefault()
                e.stopPropagation()
                onDismiss()
              }}
              className="text-ink-500 hover:text-ink-700 "
            >
              <XCircleIcon className="h-5 w-5" />
            </Button>
          )}
        </Col>
      </Row>
    </Row>
  )

  return (
    <Row
      className={clsx(
        'group relative rounded-xl px-2 py-3 transition-colors sm:px-3',
        isPinned && 'bg-primary-50',
        'hover:bg-primary-100',
        getHighlightClass(highlighted)
      )}
      onClickCapture={handleFrameClickCapture}
      onAuxClickCapture={handleFrameAuxClickCapture}
      onClick={!link && onClick ? handleActionClick : undefined}
      onKeyDown={!link && onClick ? handleActionKeyDown : undefined}
      role={!link && onClick ? 'button' : undefined}
      tabIndex={!link && onClick ? 0 : undefined}
    >
      {customBackground}
      {link && (
        <Link
          prefetch={false}
          href={link}
          aria-label={[
            'Open notification',
            notification.sourceContractTitle ||
              notification.sourceTitle ||
              notification.sourceUserUsername,
          ]
            .filter(Boolean)
            .join(' about ')}
          className="focus-visible:outline-primary-500 absolute inset-0 z-0 cursor-pointer focus-visible:outline-solid focus-visible:outline-2"
          onClick={onClick}
        />
      )}
      <Col
        className={clsx(
          'relative z-10 w-full',
          // For link-backed notifications, let non-interactive content clicks
          // pass through to the sibling overlay <Link>, while real nested
          // controls keep their own pointer handling.
          link &&
            'pointer-events-none **:data-stop-notification-click:pointer-events-auto **:[[role=button]]:pointer-events-auto **:[[role=link]]:pointer-events-auto [&_a]:pointer-events-auto [&_button]:pointer-events-auto [&_input]:pointer-events-auto [&_select]:pointer-events-auto [&_summary]:pointer-events-auto [&_textarea]:pointer-events-auto'
        )}
      >
        {frameObject}
      </Col>
    </Row>
  )
}

export function ParentNotificationHeader(props: { children: ReactNode; highlighted: boolean }) {
  const { children, highlighted } = props
  const highlightedClass = getHighlightClass(highlighted)

  return (
    <div className={clsx('line-clamp-3 px-2 pt-3 text-base', highlightedClass)}>{children}</div>
  )
}
