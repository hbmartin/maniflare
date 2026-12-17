import { ChevronDownIcon, ChevronUpIcon, GiftIcon } from '@heroicons/react/20/solid'
import clsx from 'clsx'
import { useContext } from 'react'

import { usePersistentInMemoryState } from 'client-common/hooks/use-persistent-in-memory-state'
import type { NotificationGroup } from 'common/notification'
import { RelativeTimestamp } from 'web/components/relative-timestamp'
import { DateContext } from 'web/lib/member-timezone'
import { bonusRollupItems, bonusRollupText } from './inbox-items'
import { NotificationItem } from './notification-types'

/**
 * A day's mana bonuses as one line, "Ṁ75 in bonuses today", that opens to
 * show each. Like a market's group, each is read when it's opened. Staying
 * open doesn't depend on the list: the line moves out of Unread once read.
 */
export function BonusRollup(props: { group: NotificationGroup; now: number }) {
  const { group, now } = props
  const { notifications, isSeen, latestCreatedTime, groupedById } = group
  const { timeZone } = useContext(DateContext)
  const [expanded, setExpanded] = usePersistentInMemoryState(
    false,
    `bonus-rollup-${notifications[0].userId}-${groupedById}`
  )

  return (
    <div>
      <button
        type="button"
        aria-expanded={expanded}
        onClick={() => setExpanded((open) => !open)}
        className={clsx(
          'hover:bg-primary-100 flex w-full items-center gap-3 rounded-xl px-2 py-3 text-left text-sm sm:px-3 md:text-base',
          isSeen ? 'text-ink-700' : 'text-ink-1000 bg-primary-50'
        )}
      >
        <span className="bg-primary-100 text-primary-700 flex h-10 w-10 shrink-0 items-center justify-center rounded-full">
          <GiftIcon className="h-5 w-5" aria-hidden />
        </span>
        <span className="min-w-0 flex-1 font-semibold">
          {bonusRollupText(notifications, now, timeZone)}
        </span>
        {!isSeen && (
          <span className="bg-primary-600 h-2 w-2 shrink-0 rounded-full">
            <span className="sr-only">Unread</span>
          </span>
        )}
        <RelativeTimestamp
          time={latestCreatedTime}
          className={clsx('text-xs', isSeen ? 'text-ink-600' : 'text-primary-700')}
        />
        {expanded ? (
          <ChevronUpIcon className="text-ink-500 h-5 w-5 shrink-0" aria-hidden />
        ) : (
          <ChevronDownIcon className="text-ink-500 h-5 w-5 shrink-0" aria-hidden />
        )}
      </button>
      {expanded &&
        bonusRollupItems(notifications).map((notification) => (
          <NotificationItem key={notification.id} notification={notification} />
        ))}
    </div>
  )
}
