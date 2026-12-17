// @vitest-environment happy-dom
import assert from 'node:assert/strict'
import { act } from 'react'
import { createRoot } from 'react-dom/client'
import { test, vi } from 'vitest'

import type { Notification, NotificationGroup } from 'common/notification'
import { BonusRollup } from './bonus-rollup'

vi.mock('./notification-types', () => ({
  NotificationItem: (props: { notification: Notification }) => (
    <p>
      {props.notification.sourceType} {props.notification.sourceText}
    </p>
  ),
}))

test("a day's bonuses show as one line that opens to each, unread until they're read", async () => {
  // Midday UTC: the same day in the default timezone, whichever it is.
  const now = Date.UTC(2026, 11, 16, 12)
  const base = { userId: 'u', createdTime: now - 60_000, isSeen: false }
  const notifications = [
    { ...base, id: 'a', sourceType: 'bonus', sourceTitle: 'M', sourceText: '10' },
    { ...base, id: 'b', sourceType: 'bonus', sourceTitle: 'M', sourceText: '15' },
    { ...base, id: 'q', sourceType: 'quest_reward', sourceText: '50', isSeen: true },
  ] as Notification[]
  const group: NotificationGroup = {
    notifications,
    groupedById: 'today-mana-bonuses',
    isSeen: false,
    latestCreatedTime: now - 60_000,
  }
  const container = document.createElement('div')
  const root = createRoot(container)
  try {
    await act(async () => root.render(<BonusRollup group={group} now={now} />))
    const line = container.querySelector('button')!
    assert.match(line.textContent ?? '', /^Ṁ75 in bonuses todayUnread/)
    assert.equal(line.getAttribute('aria-expanded'), 'false')
    assert.equal(container.querySelectorAll('p').length, 0)

    await act(async () => line.click())
    assert.equal(line.getAttribute('aria-expanded'), 'true')
    assert.deepEqual(
      Array.from(container.querySelectorAll('p'), (p) => p.textContent),
      ['bonus 25', 'quest_reward 50']
    )
  } finally {
    act(() => root.unmount())
  }
})
