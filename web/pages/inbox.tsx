import {
  ArrowLeftIcon,
  ChevronDownIcon,
  ChevronUpIcon,
  Cog6ToothIcon,
  InboxIcon,
} from '@heroicons/react/20/solid'
import Link from 'next/link'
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
  notificationTitle,
} from 'common/notification'
import { PrivateUser, User } from 'common/user'
import { formatDate } from 'common/util/dates'
import { maybePluralize } from 'common/util/format'
import { groupBy, sortBy } from 'lodash'
import { useRouter } from 'next/router'
import { createParser, parseAsString, useQueryState } from 'nuqs'
import { ReactNode, useContext, useState } from 'react'
import { NeedsYouSection } from 'web/components/home/needs-you-section'
import { Page } from 'web/components/layout/page'
import { PageHeader } from 'web/components/layout/page-header'
import { SectionHeading } from 'web/components/layout/section-heading'
import { ControlledTabs } from 'web/components/layout/tabs'
import { NotificationSettings } from 'web/components/notification-settings'
import { BonusRollup } from 'web/components/notifications/bonus-rollup'
import {
  INBOX_TABS,
  inboxTabFor,
  isBonusRollup,
  repeatsPreviousMarket,
  type InboxTab,
} from 'web/components/notifications/inbox-items'
import {
  MarkNotificationSeenContext,
  useMarkNotificationSeen,
} from 'web/components/notifications/mark-notification-seen'
import {
  NUM_SUMMARY_LINES,
  ParentNotificationHeader,
  QuestionOrGroupLink,
} from 'web/components/notifications/notification-helpers'
import { NotificationItem } from 'web/components/notifications/notification-types'
import { SEO } from 'web/components/SEO'
import { ShowMoreLessButton } from 'web/components/widgets/show-more-less-button'
import { SkeletonRows } from 'web/components/widgets/skeleton'
import { Pagination } from 'web/components/widgets/pagination'
import { useNeedsYou } from 'web/hooks/use-needs-you'
import { usePersistentLocalState } from 'web/hooks/use-persistent-local-state'
import { useIsAuthorized, usePrivateUser, useUser } from 'web/hooks/use-user'
import { api } from 'web/lib/api/api'
import { DateContext, isHydrated, useMemberTimezone } from 'web/lib/member-timezone'

const notificationPage = createParser<number>({
  parse: (value) => {
    const page = Number(value)
    return /^\d+$/.test(value) && Number.isSafeInteger(page) ? page : null
  },
  serialize: String,
})
  .withDefault(0)
  .withOptions({ history: 'push', scroll: true, clearOnDefault: false })

export default function InboxPage() {
  const privateUser = usePrivateUser()
  const user = useUser()
  const router = useRouter()
  return (
    <Page trackPageView="notifications page">
      <div className="w-full px-4 pb-8 lg:px-8">
        {privateUser && user && router.isReady ? (
          <NotificationsContent key={user.id} user={user} privateUser={privateUser} />
        ) : (
          <>
            <InboxSEO title="Inbox" />
            <PageHeader title="Inbox" />
            <SkeletonRows rows={5} />
          </>
        )}
      </div>
    </Page>
  )
}

const InboxSEO = (props: { title: string }) => (
  <SEO
    title={props.title}
    description="Updates from your markets and other club members."
    url="/inbox"
  />
)

const markSeenError = 'Couldn’t mark an update as read. Open it again to retry.'
const inboxTab = parseAsString
  .withDefault('all')
  .withOptions({ history: 'push', scroll: true, clearOnDefault: false })

function NotificationsContent(props: { privateUser: PrivateUser; user: User }) {
  const { privateUser, user } = props
  const isAuthorized = useIsAuthorized() === true
  const [requestedPage, setPage] = useQueryState('p', notificationPage)
  const [tab, setTab] = useQueryState('tab', inboxTab)
  const [section] = useQueryState('section')
  const [previousTab, setPreviousTab] = useState<InboxTab>('all')
  const [marking, setMarking] = useState(false)
  const [status, setStatus] = useState('')
  const {
    groupedNotifications,
    pinnedNotifications,
    groupedNewMarketNotifications,
    groupedMentionNotifications,
    markAllAsSeen,
    markIdsAsSeen,
    loadFailed,
    retry,
  } = useGroupedNotifications(
    user,
    (params) => api('get-notifications', params),
    usePersistentLocalState,
    isAuthorized,
    useMemberTimezone()
  )
  const markNotificationSeen = useMarkNotificationSeen(
    isAuthorized,
    (ids) => {
      markIdsAsSeen(ids)
      setStatus((current) => (current === markSeenError ? '' : current))
    },
    () => setStatus(markSeenError)
  )
  const current = inboxTabFor(tab)
  const settings = current === 'settings'
  const activeIndex = Math.max(
    0,
    INBOX_TABS.findIndex((t) => t === current)
  )
  const pagination = { requestedPage, setPage, loadFailed }
  const hasUnread =
    groupedNotifications?.some((group) => !group.isSeen) ||
    pinnedNotifications?.some((n) => !n.isSeen)

  const changeTab = (target: string) => {
    setTab(target)
    setPage(0)
    setStatus('')
  }
  const markRead = async () => {
    if (marking || !isAuthorized) return
    const since = Date.now()
    setMarking(true)
    setStatus('')
    try {
      await api('markallnotifications')
      markAllAsSeen(since)
      setStatus('Marked all as read.')
    } catch {
      setStatus('Couldn’t mark notifications as read. Try again.')
    } finally {
      setMarking(false)
    }
  }

  return (
    <MarkNotificationSeenContext.Provider value={markNotificationSeen}>
      <InboxSEO title={settings ? 'Inbox settings' : 'Inbox'} />
      <PageHeader title={settings ? 'Inbox settings' : 'Inbox'} className="pb-2">
        <button
          type="button"
          className="text-primary-700 hover:bg-primary-50 flex min-h-11 items-center gap-1.5 rounded-lg px-2 font-semibold"
          onClick={() => {
            if (!settings) setPreviousTab(INBOX_TABS[activeIndex])
            changeTab(settings ? previousTab : 'settings')
          }}
        >
          {settings ? (
            <ArrowLeftIcon aria-hidden className="h-5 w-5" />
          ) : (
            <Cog6ToothIcon aria-hidden className="h-5 w-5" />
          )}
          {settings ? 'Back to Inbox' : 'Settings'}
        </button>
      </PageHeader>
      {settings ? (
        <NotificationSettings navigateToSection={section ?? undefined} privateUser={privateUser} />
      ) : (
        <>
          {loadFailed && (
            <div
              role="alert"
              className="bg-canvas-50 border-ink-200 mt-2 flex flex-wrap items-center justify-between gap-2 rounded-lg border px-3 py-2"
            >
              {groupedNotifications?.length || pinnedNotifications?.length
                ? 'Couldn’t refresh your inbox. These updates may be out of date.'
                : 'Couldn’t load your inbox.'}
              <button
                type="button"
                onClick={retry}
                className="text-primary-700 min-h-11 font-semibold"
              >
                Try again
              </button>
            </div>
          )}
          {current === 'all' && (
            <InboxActions lastUpdate={groupedNotifications?.[0]?.latestCreatedTime} />
          )}
          {hasUnread && (
            <div className="bg-primary-50 text-primary-700 mt-2 flex flex-wrap items-center justify-between gap-x-2 rounded-lg px-3 text-sm">
              <span className="inline-flex items-center gap-2 py-2 font-semibold">
                Unread updates
              </span>
              <button
                type="button"
                disabled={marking}
                onClick={markRead}
                className="min-h-11 font-semibold underline underline-offset-2"
              >
                {marking ? 'Marking as read…' : 'Mark all read'}
              </button>
            </div>
          )}
          <p role="status" className="text-ink-700 text-sm">
            {status}
          </p>
          <ControlledTabs
            trackingName="notification tabs"
            labelClassName="mr-0! text-base! font-semibold! aria-[selected=false]:text-ink-700!"
            labelsParentClassName="gap-3 sm:gap-5"
            activeIndex={activeIndex}
            onClick={changeTab}
            tabs={[
              {
                queryString: 'all',
                title: 'All',
                content: (
                  <NotificationsList
                    {...pagination}
                    groups={groupedNotifications}
                    pinned={pinnedNotifications}
                    tab="all"
                  />
                ),
              },
              {
                queryString: 'mentions',
                title: 'Mentions',
                content: (
                  <NotificationsList
                    {...pagination}
                    groups={groupedMentionNotifications}
                    tab="mentions"
                  />
                ),
              },
              {
                queryString: 'new-markets',
                title: 'New markets',
                content: (
                  <>
                    <p className="text-ink-700 mt-3">New markets from members you follow.</p>
                    <NotificationsList
                      {...pagination}
                      groups={groupedNewMarketNotifications}
                      tab="new-markets"
                    />
                  </>
                ),
              },
            ]}
          />
        </>
      )}
    </MarkNotificationSeenContext.Provider>
  )
}

function InboxActions({ lastUpdate }: { lastUpdate?: number }) {
  const needsYou = useNeedsYou(undefined, lastUpdate)
  if (!needsYou?.toResolve.length) return null
  return (
    <div className="my-3">
      <NeedsYouSection
        needsYou={{ toResolve: needsYou.toResolve, closingSoon: [] }}
        open={false}
        title="Needs action"
      />
    </div>
  )
}

function PinnedNotifications({ items }: { items: Notification[] }) {
  const [expanded, setExpanded] = usePersistentLocalState(true, 'pinned-notifications-expanded')
  const [saving, setSaving] = useState(false)
  const [failed, setFailed] = useState(false)
  const dismiss = async () => {
    setSaving(true)
    setFailed(false)
    try {
      await api('mark-notifications-read', { notificationIds: items.map((n) => n.id) })
    } catch {
      setFailed(true)
    } finally {
      setSaving(false)
    }
  }
  return (
    <section className="border-primary-300 mt-4 rounded-xl border">
      <div className="bg-primary-50 flex flex-wrap items-center justify-between gap-x-2 rounded-xl px-3">
        <h2>
          <button
            type="button"
            className="text-primary-700 flex min-h-11 items-center gap-1 font-semibold"
            aria-expanded={expanded}
            onClick={() => setExpanded(!expanded)}
          >
            {expanded ? (
              <ChevronUpIcon aria-hidden className="h-5 w-5" />
            ) : (
              <ChevronDownIcon aria-hidden className="h-5 w-5" />
            )}
            Needs attention ({items.length})
          </button>
        </h2>
        <button
          type="button"
          disabled={saving}
          onClick={dismiss}
          className="text-primary-700 min-h-11 text-sm font-semibold"
        >
          Dismiss all
        </button>
      </div>
      {failed && (
        <p role="alert" className="text-error px-3">
          Couldn’t dismiss these updates. Try again.
        </p>
      )}
      {expanded && <NotificationItems items={items} />}
    </section>
  )
}

// Single updates in a row, each naming its market unless the one before it did.
function NotificationItems({ items }: { items: Notification[] }) {
  const repeats = repeatsPreviousMarket(items.map((n) => [n]))
  return (
    <>
      {items.map((notification, i) => (
        <NotificationItem
          key={notification.id}
          notification={notification}
          isChildOfGroup={repeats[i]}
        />
      ))}
    </>
  )
}

const emptyStates = {
  all: ['No updates yet', 'Bets, replies and results will appear here.', '/', 'Browse markets'],
  mentions: [
    'No mentions yet',
    'When someone comments on your market, you’ll see it here.',
    '/',
    'Browse markets',
  ],
  'new-markets': [
    'No new markets yet',
    'Follow a member to see the markets they create here.',
    '/club/leaderboard',
    'Find members',
  ],
}

function NotificationsList(props: {
  requestedPage: number
  setPage: (page: number) => void
  groups: NotificationGroup[] | undefined
  pinned?: Notification[]
  loadFailed: boolean
  tab: keyof typeof emptyStates
}) {
  const { groups, pinned, requestedPage, setPage, tab, loadFailed } = props
  // Seen notifications are grouped by day in the Member's timezone, with the
  // year when it isn't the one the page was rendered in.
  const { timeZone, renderedAt } = useContext(DateContext)
  const [now] = useState(() => (isHydrated() ? Date.now() : renderedAt))
  if (!groups) return loadFailed ? null : <SkeletonRows rows={5} />
  const [title, explanation, href, action] = emptyStates[tab]
  const lastPage = Math.max(0, Math.ceil(groups.length / NOTIFICATIONS_PER_PAGE) - 1)
  const page = Math.min(requestedPage, lastPage)
  const start = page * NOTIFICATIONS_PER_PAGE
  const ordered = [...groups.filter((g) => !g.isSeen), ...groups.filter((g) => g.isSeen)]
  const grouped = groupBy(ordered.slice(start, start + NOTIFICATIONS_PER_PAGE), (group) =>
    group.isSeen ? formatDate(group.latestCreatedTime, renderedAt, timeZone) : 'Unread'
  )
  return (
    <>
      {!!pinned?.length && <PinnedNotifications items={pinned} />}
      {!groups.length && !pinned?.length && !loadFailed && (
        <div className="mx-auto flex max-w-sm flex-col items-center px-4 py-12 text-center">
          <InboxIcon className="text-primary-600 mb-3 h-9 w-9" aria-hidden />
          <SectionHeading>{title}</SectionHeading>
          <p className="text-ink-700 mt-1">{explanation}</p>
          <Link
            href={href}
            className="text-primary-700 mt-2 flex min-h-11 items-center font-semibold hover:underline"
          >
            {action}
          </Link>
        </div>
      )}
      {Object.entries(grouped).map(([heading, items]) => (
        <NotificationSection key={heading} heading={heading} items={items} now={now} />
      ))}
      {groups.length > NOTIFICATIONS_PER_PAGE && (
        <Pagination
          page={page}
          pageSize={NOTIFICATIONS_PER_PAGE}
          totalItems={groups.length}
          setPage={setPage}
        />
      )}
    </>
  )
}

// One day's updates (or the unread ones), each group naming its market unless
// the one before it did.
function NotificationSection(props: { heading: string; items: NotificationGroup[]; now: number }) {
  const { heading, items, now } = props
  const repeats = repeatsPreviousMarket(items.map((group) => group.notifications))
  return (
    <section className="mt-5">
      <SectionHeading className="mb-2">{heading}</SectionHeading>
      <ul className="bg-canvas-0 border-ink-200 divide-ink-200 divide-y rounded-xl border">
        {items.map((group, i) => (
          <li key={group.groupedById} className="isolate wrap-anywhere">
            {isBonusRollup(group.notifications) ? (
              <BonusRollup group={group} now={now} />
            ) : group.notifications.length === 1 &&
              group.notifications[0].reason !== 'market_movements' ? (
              <NotificationItem notification={group.notifications[0]} isChildOfGroup={repeats[i]} />
            ) : (
              <NotificationGroupItem notificationGroup={group} sameMarket={repeats[i]} />
            )}
          </li>
        ))}
      </ul>
    </section>
  )
}

function NotificationGroupItem(props: {
  notificationGroup: NotificationGroup
  sameMarket: boolean
}) {
  const { notificationGroup, sameMarket } = props
  const { notifications } = notificationGroup
  const groupHighlighted = !notificationGroup.isSeen
  const { sourceContractTitle } = notifications[0]
  const sourceTitle = notificationTitle(notifications[0])
  const incomeTypesToSum = ['bonus', 'tip', 'tip_and_like']
  const uniques = Object.keys(groupBy(notifications, (n) => n.sourceUserUsername)).length
  const combinedNotifs = sortBy(
    combineReactionNotifications(
      notifications.filter((n) => ReactionNotificationTypes.includes(n.sourceType))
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
  return (
    <NotificationGroupItemComponent
      notifications={combinedNotifs}
      lines={NUM_SUMMARY_LINES}
      header={
        <ParentNotificationHeader highlighted={groupHighlighted}>
          {notifications[0].reason === 'contract_from_followed_user' ? (
            <>
              {notifications.length} new markets from {notifications[0].sourceUserName}
            </>
          ) : notifications[0].reason === 'market_movements' ? (
            <>
              {notifications.length} notable 24-hour market{' '}
              {maybePluralize('movement', notifications.length)}
            </>
          ) : sameMarket ? (
            <>
              {uniques} {maybePluralize('member', uniques)} on the same market
            </>
          ) : sourceTitle || sourceContractTitle ? (
            <>
              {uniques} {maybePluralize('member', uniques)} on{' '}
              <QuestionOrGroupLink notification={notifications[0]} truncatedLength={'xl'} />
            </>
          ) : (
            <>
              Other activity from {uniques} {maybePluralize('member', uniques)}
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

  const shownNotifications = expanded ? notifications : notifications.slice(0, lines)
  return (
    <div>
      {header}
      <div className="relative whitespace-pre-line *:last:pb-6 sm:*:last:pb-4">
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
