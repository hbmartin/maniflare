import { ChevronDownIcon, ChevronUpIcon } from '@heroicons/react/solid'
import { useEvent } from 'client-common/hooks/use-event'
import {
  NOTIFICATIONS_PER_PAGE,
  useGroupedNotifications,
} from 'client-common/hooks/use-notifications'
import clsx from 'clsx'
import {
  combineAndSumIncomeNotifications,
  combineReactionNotifications,
  Notification,
  NotificationGroup,
  ReactionNotificationTypes,
} from 'common/notification'
import { PrivateUser, User } from 'common/user'
import { maybePluralize } from 'common/util/format'
import { groupBy, sortBy } from 'lodash'
import { useRouter } from 'next/router'
import { createParser, useQueryState } from 'nuqs'
import { Fragment, ReactNode, useEffect, useMemo, useState } from 'react'
import { Col } from 'web/components/layout/col'
import { Page } from 'web/components/layout/page'
import { PageHeader } from 'web/components/layout/page-header'
import { Row } from 'web/components/layout/row'
import { QueryUncontrolledTabs } from 'web/components/layout/tabs'
import { NotificationSettings } from 'web/components/notification-settings'
import {
  NUM_SUMMARY_LINES,
  ParentNotificationHeader,
  QuestionOrGroupLink,
} from 'web/components/notifications/notification-helpers'
import { NotificationItem } from 'web/components/notifications/notification-types'
import { SEO } from 'web/components/SEO'
import { ShowMoreLessButton } from 'web/components/widgets/collapsible-content'
import { LoadingIndicator } from 'web/components/widgets/loading-indicator'
import { Pagination } from 'web/components/widgets/pagination'
import { useIsPageVisible } from 'web/hooks/use-page-visible'
import { usePersistentLocalState } from 'web/hooks/use-persistent-local-state'
import { useRedirectIfSignedOut } from 'web/hooks/use-redirect-if-signed-out'
import { useIsAuthorized, usePrivateUser, useUser } from 'web/hooks/use-user'
import { api } from 'web/lib/api/api'

const notificationPage = createParser<number>({
  parse: (value) => {
    const page = Number(value)
    return /^\d+$/.test(value) && Number.isSafeInteger(page) ? page : null
  },
  serialize: String,
})
  .withDefault(0)
  .withOptions({ history: 'push', scroll: true, clearOnDefault: false })

export default function NotificationsPage() {
  const privateUser = usePrivateUser()
  const user = useUser()
  useRedirectIfSignedOut()
  const [navigateToSection, setNavigateToSection] = useState<string>()
  const router = useRouter()
  useEffect(() => {
    if (!router.isReady) return
    const query = { ...router.query }
    if (query.section) {
      setNavigateToSection(query.section as string)
    }
  }, [router.query])

  return (
    <Page trackPageView={'notifications page'}>
      <div className="w-full px-4">
        <PageHeader>Notifications</PageHeader>
        <SEO title="Notifications" description="Your notifications" />
        {privateUser && user && router.isReady ? (
          <NotificationsContent
            user={user}
            privateUser={privateUser}
            section={navigateToSection}
          />
        ) : null}
      </div>
    </Page>
  )
}

function NotificationsContent(props: {
  privateUser: PrivateUser
  user: User
  section?: string
}) {
  const { privateUser, user, section } = props
  const isAuthorized = useIsAuthorized() === true
  const [requestedPage, setPage] = useQueryState('p', notificationPage)
  const pagination = { requestedPage, setPage }
  const {
    groupedNotifications,
    pinnedNotifications,
    mostRecentNotification,
    groupedNewMarketNotifications,
    groupedMentionNotifications,
    markAllAsSeen,
  } = useGroupedNotifications(
    user,
    (params) => api('get-notifications', params),
    usePersistentLocalState,
    isAuthorized
  )
  const [unseenNewMarketNotifs, setNewMarketNotifsAsSeen] = useState(
    groupedNewMarketNotifications?.filter((n) => !n.isSeen).length ?? 0
  )

  return (
    <div className="relative h-full w-full">
      {privateUser && (
        <QueryUncontrolledTabs
          trackingName={'notification tabs'}
          labelClassName={'relative pb-2 pt-1 '}
          className={'mb-0 sm:mb-2'}
          onClick={(title) => {
            if (title === 'Following') setNewMarketNotifsAsSeen(0)
          }}
          labelsParentClassName={'gap-3'}
          tabs={[
            {
              title: 'General',
              content: (
                <NotificationsList
                  {...pagination}
                  privateUser={privateUser}
                  groupedNotifications={groupedNotifications}
                  pinnedNotifications={pinnedNotifications}
                  mostRecentNotification={mostRecentNotification}
                  markAllAsSeen={markAllAsSeen}
                />
              ),
            },
            {
              title: 'Following',
              inlineTabIcon:
                unseenNewMarketNotifs > 0 ? (
                  <div
                    className={
                      'text-ink-0 bg-primary-400 ml-2 min-w-[15px] rounded-full px-2 text-xs'
                    }
                  >
                    {unseenNewMarketNotifs}
                  </div>
                ) : undefined,
              content: (
                <NotificationsList
                  {...pagination}
                  groupedNotifications={groupedNewMarketNotifications}
                  emptyTitle={
                    "You don't have any new question notifications from followed users, yet. Try following some users to see more."
                  }
                  markAllAsSeen={markAllAsSeen}
                />
              ),
            },
            {
              title: 'Mentions',
              content: (
                <NotificationsList
                  {...pagination}
                  groupedNotifications={groupedMentionNotifications}
                  markAllAsSeen={markAllAsSeen}
                />
              ),
            },
            {
              queryString: 'Settings',
              title: 'Settings',
              content: (
                <NotificationSettings
                  navigateToSection={section}
                  privateUser={privateUser}
                />
              ),
            },
          ]}
        />
      )}
    </div>
  )
}

function RenderNotificationGroups(props: {
  notificationGroups: NotificationGroup[]
  totalItems: number
  page: number
  setPage: (page: number) => void
}) {
  const { notificationGroups, page, setPage, totalItems } = props

  const grayLine = <div className="bg-ink-300 mx-2 box-border h-[1.5px]" />
  const alwaysGroupTypes = ['market_movements']
  return (
    <>
      {notificationGroups.map((notification) => (
        <Fragment key={notification.groupedById}>
          {notification.notifications.length === 1 &&
          !alwaysGroupTypes.includes(notification.notifications[0].reason) ? (
            <>
              <NotificationItem
                notification={notification.notifications[0]}
                key={notification.notifications[0].id}
              />
              {grayLine}
            </>
          ) : (
            <>
              <NotificationGroupItem
                notificationGroup={notification}
                key={notification.groupedById}
              />
              {grayLine}
            </>
          )}
        </Fragment>
      ))}
      {notificationGroups.length > 0 && totalItems > NOTIFICATIONS_PER_PAGE && (
        <Pagination
          page={page}
          pageSize={NOTIFICATIONS_PER_PAGE}
          totalItems={totalItems}
          setPage={setPage}
        />
      )}
    </>
  )
}

export function NotificationsList(props: {
  requestedPage: number
  setPage: (page: number) => void
  groupedNotifications: NotificationGroup[] | undefined
  pinnedNotifications?: Notification[]
  privateUser?: PrivateUser
  mostRecentNotification?: Notification
  emptyTitle?: string
  markAllAsSeen?: () => void
}) {
  const {
    privateUser,
    emptyTitle,
    groupedNotifications,
    mostRecentNotification,
    markAllAsSeen,
    pinnedNotifications,
    requestedPage,
    setPage,
  } = props
  const lastPage = Math.max(
    0,
    Math.ceil((groupedNotifications?.length ?? 0) / NOTIFICATIONS_PER_PAGE) - 1
  )
  const page = Math.min(requestedPage, lastPage)
  const user = useUser()
  const [pinnedExpanded, setPinnedExpanded] = usePersistentLocalState(
    true,
    'pinned-notifications-expanded'
  )

  // groupedNotifications keeps its identity until the list changes.
  const paginatedGroupedNotifications = useMemo(() => {
    const start = page * NOTIFICATIONS_PER_PAGE
    const end = start + NOTIFICATIONS_PER_PAGE
    return groupedNotifications?.slice(start, end)
  }, [groupedNotifications, page])

  const isPageVisible = useIsPageVisible()
  const markSeen = useEvent(markAllAsSeen)
  const userId = privateUser?.id
  const isAuthorized = useIsAuthorized() === true

  useEffect(() => {
    if (!userId || !isAuthorized || !isPageVisible) return
    api('markallnotifications').catch((error) =>
      console.error('Could not mark notifications as seen', error)
    )
    markSeen?.()
  }, [
    userId,
    isAuthorized,
    isPageVisible,
    mostRecentNotification?.id,
    markSeen,
  ])

  return (
    <Col className="gap-2">
      {pinnedNotifications && pinnedNotifications.length > 0 && (
        <Col className="gap-1 rounded-md border-2 border-indigo-500 p-2">
          <Row
            className={clsx(
              'bg-primary-100',
              'cursor-pointer items-center justify-between px-3 py-2'
            )}
            onClick={() => setPinnedExpanded(!pinnedExpanded)}
          >
            <span>
              {pinnedNotifications.length}{' '}
              {maybePluralize('comment', pinnedNotifications.length)} that may
              need your attention
            </span>
            <Row className="items-center gap-2">
              <button
                className="text-primary-700 hover:text-primary-900 text-sm font-medium"
                onClick={(e) => {
                  e.stopPropagation()
                  api('mark-notifications-read', {
                    notificationIds: pinnedNotifications.map((n) => n.id),
                  })
                }}
              >
                Clear all
              </button>
              {pinnedExpanded ? (
                <ChevronUpIcon className="h-5 w-5" />
              ) : (
                <ChevronDownIcon className="h-5 w-5" />
              )}
            </Row>
          </Row>
          {pinnedExpanded &&
            pinnedNotifications.map((notification) => (
              <NotificationItem
                key={notification.id}
                notification={notification}
              />
            ))}
        </Col>
      )}

      {groupedNotifications === undefined && user && <LoadingIndicator />}
      {groupedNotifications &&
        groupedNotifications.length === 0 &&
        (!pinnedNotifications || pinnedNotifications.length === 0) && (
          <div className="text-ink-500 mt-4 text-center">
            {emptyTitle ? emptyTitle : `You don't have any notifications yet.`}
          </div>
        )}
      {paginatedGroupedNotifications &&
        paginatedGroupedNotifications.length > 0 && (
          <RenderNotificationGroups
            notificationGroups={paginatedGroupedNotifications}
            totalItems={groupedNotifications?.length ?? 0}
            page={page}
            setPage={setPage}
          />
        )}
    </Col>
  )
}

function NotificationGroupItem(props: {
  notificationGroup: NotificationGroup
  className?: string
}) {
  const { notificationGroup } = props
  const { notifications } = notificationGroup
  const [groupHighlighted] = useState(notifications.some((n) => !n.isSeen))
  const { sourceTitle, sourceContractTitle } = notifications[0]
  const incomeTypesToSum = ['bonus', 'tip', 'tip_and_like']
  const uniques = Object.keys(
    groupBy(notifications, (n) => n.sourceUserUsername)
  ).length
  const combinedNotifs = sortBy(
    combineReactionNotifications(
      notifications.filter((n) =>
        ReactionNotificationTypes.includes(n.sourceType)
      )
    )
      .concat(
        notifications.filter(
          (n) =>
            !ReactionNotificationTypes.includes(n.sourceType) &&
            !incomeTypesToSum.includes(n.sourceType)
        )
      )
      .concat(
        combineAndSumIncomeNotifications(
          notifications.filter((n) => incomeTypesToSum.includes(n.sourceType))
        )
      ),
    'createdTime'
  ).reverse()
  const questNotifs = notifications.some((n) => n.reason === 'quest_payout')

  return (
    <NotificationGroupItemComponent
      notifications={combinedNotifs}
      lines={NUM_SUMMARY_LINES}
      header={
        <ParentNotificationHeader highlighted={groupHighlighted}>
          {notifications.some(
            (n) => n.reason === 'contract_from_followed_user'
          ) ? (
            <>
              {notifications.length} new questions from{' '}
              {notifications[0].sourceUserName}
            </>
          ) : questNotifs ? (
            <>
              {notifications.length}{' '}
              {maybePluralize('quest', notifications.length)} completed
            </>
          ) : notifications[0].reason === 'market_movements' ? (
            <>
              {notifications.length} notable 24-hour market{' '}
              {maybePluralize('movement', notifications.length)}
            </>
          ) : sourceTitle || sourceContractTitle ? (
            <>
              {uniques} {maybePluralize('user', uniques)} on{' '}
              <QuestionOrGroupLink
                notification={notifications[0]}
                truncatedLength={'xl'}
              />
            </>
          ) : (
            <>
              Other activity from {uniques} {maybePluralize('user', uniques)}
            </>
          )}
        </ParentNotificationHeader>
      }
    />
  )
}

function NotificationGroupItemComponent(props: {
  notifications: Notification[]
  header: ReactNode
  lines: number
}) {
  const { notifications, lines, header } = props
  const numNotifications = notifications.length

  const needsExpanding = numNotifications > lines
  const [expanded, setExpanded] = useState(false)
  const onExpandHandler = (event: React.MouseEvent<HTMLDivElement>) => {
    if (event.ctrlKey || event.metaKey) return
    setExpanded(!expanded)
  }

  const shownNotifications = expanded
    ? notifications
    : notifications.slice(0, lines)
  return (
    <div>
      {header}
      <div className="relative whitespace-pre-line last:[&>*]:pb-6 sm:last:[&>*]:pb-4">
        {needsExpanding && (
          // z-20 keeps this expander above a link-backed notification's full-row
          // overlay <Link> (z-0) and content layer (z-10).
          <div className={clsx('absolute bottom-0 right-4 z-20')}>
            <ShowMoreLessButton
              onClick={onExpandHandler}
              isCollapsed={!expanded}
              howManyMore={numNotifications - lines}
            />
          </div>
        )}
        {shownNotifications.map((notification) => {
          return (
            <NotificationItem
              notification={notification}
              key={notification.id}
              isChildOfGroup={shownNotifications.length > 1}
            />
          )
        })}
      </div>
    </div>
  )
}
