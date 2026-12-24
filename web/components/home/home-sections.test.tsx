import assert from 'node:assert/strict'
import { renderToStaticMarkup } from 'react-dom/server'
import { test } from 'vitest'

import type { HomeSummary } from 'common/home'
import type { User } from 'common/user'
import { HomeSections } from './home-sections'

const user = { id: 'member' } as User
const summary = { netWorth: 1028, today: 0, thisWeek: 0, streak: 0, checklist: {} } as HomeSummary

const render = (changes: Partial<HomeSummary>) =>
  renderToStaticMarkup(
    <HomeSections
      user={user}
      summary={{ ...summary, ...changes }}
      choices={{ getStartedDismissed: true }}
    />
  )

const labels = (html: string) =>
  [...html.matchAll(/<dt[^>]*>(.*?)<\/dt>/g)].map(([, label]) => label.replace(/<[^>]+>/g, ''))
const columns = (html: string) => Number(html.match(/_repeat\((\d)/)?.[1]) + 1

test('Your line has a column for each figure it shows, and none for a streak not begun', () => {
  const none = render({})
  assert.deepEqual(labels(none), ['Net worth', 'Today', 'This week'])
  assert.equal(columns(none), 3)

  const streak = render({ streak: 3, streakToday: true })
  assert.deepEqual(labels(streak), ['Net worth', 'Today', 'This week', 'Streak'])
  assert.equal(columns(streak), 4)
})
