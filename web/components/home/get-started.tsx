import { ChevronDownIcon } from '@heroicons/react/20/solid'
import clsx from 'clsx'
import { uniq } from 'lodash'
import Link from 'next/link'
import { useEffect, useId, useState } from 'react'

import { QUEST_DETAILS } from 'common/quest'
import { formatMoney } from 'common/util/format'
import { SECTION_HEADING_CLASS } from 'web/components/layout/section-heading'
import { DrawnCheck } from 'web/components/motion/drawn-check'
import { usePersistentLocalState } from 'web/hooks/use-persistent-local-state'
import { useUser } from 'web/hooks/use-user'
import type { Step, StepKey } from './get-started-steps'

const STEPS: Record<StepKey, { title: string; hint: string; href?: string; stamp: string }> = {
  bet: { title: 'Place a bet', hint: 'Open a market and choose an outcome.', stamp: '🎲' },
  comment: {
    title: 'Comment on a market',
    hint: 'Say why you bet the way you did. Trash talk welcome.',
    stamp: '💬',
  },
  create: {
    title: 'Create a market',
    hint: 'Ask the club a question.',
    href: '/create',
    stamp: '✍️',
  },
  photo: {
    title: 'Add a photo',
    hint: 'So members know who to blame.',
    href: '/settings',
    stamp: '📸',
  },
  invite: {
    title: 'Invite someone',
    hint: 'Bring a friend into the club.',
    href: '/me/invitations',
    stamp: '💌',
  },
}

/** Club initiation opens on request and remembers the Member’s choice. */
export function GetStarted(props: {
  steps: Step[]
  folded: boolean
  onFold: (folded: boolean) => void
  onDismiss: () => void
}) {
  const { steps, folded, onFold, onDismiss } = props
  const done = steps.filter((step) => step.done).length
  const next = steps.find((step) => !step.done)
  const fresh = useFreshChecks(steps)
  const listId = useId()
  const expanded = !folded
  return (
    <section
      aria-labelledby="get-started-title"
      className="bg-canvas-0 border-ink-200 rounded-2xl border px-4 py-1"
    >
      <div className="flex items-center gap-3">
        <h2 className={clsx(SECTION_HEADING_CLASS, 'min-w-0 flex-1')}>
          <button
            type="button"
            aria-expanded={expanded}
            aria-controls={listId}
            onClick={() => onFold(expanded)}
            className="flex min-h-11 w-full min-w-0 flex-wrap items-center gap-x-2 py-1 text-left"
          >
            <span id="get-started-title" className="shrink-0">
              Club initiation
            </span>
            <span className="text-ink-600 text-sm font-normal">
              {done} of {steps.length} done
            </span>
            {folded && next && (
              <span className="text-ink-600 min-w-0 text-sm font-normal">
                · Next: {STEPS[next.key].title.toLowerCase()}
              </span>
            )}
            <ChevronDownIcon
              aria-hidden
              className={clsx('text-ink-600 ml-auto h-5 w-5 shrink-0', expanded && 'rotate-180')}
            />
          </button>
        </h2>
        {folded !== true && (
          <button
            type="button"
            onClick={onDismiss}
            aria-label="Dismiss club initiation"
            className="text-primary-700 min-h-11 shrink-0 text-sm font-semibold"
          >
            Dismiss
          </button>
        )}
      </div>
      <ol
        id={listId}
        hidden={folded}
        className={clsx('gap-x-6 pb-2', folded ? 'hidden' : 'grid sm:grid-cols-2')}
      >
        {steps.map(({ key, done }) => {
          const { title, hint, href, stamp } = STEPS[key]
          return (
            <li key={key} className="flex items-start gap-3 py-1.5">
              <span aria-hidden className="punch relative shrink-0" data-done={done || undefined}>
                {done ? stamp : null}
                {done && (
                  <DrawnCheck fresh={fresh(key)} className="absolute -bottom-1 -right-1 h-4 w-4" />
                )}
              </span>
              <div className="min-w-0">
                <p className={clsx('font-semibold', done ? 'text-ink-600' : 'text-ink-1000')}>
                  {href && !done ? (
                    <Link
                      href={href}
                      prefetch={false}
                      className="text-primary-700 inline-flex min-h-11 items-center hover:underline"
                    >
                      {title}
                    </Link>
                  ) : (
                    title
                  )}
                  <span className="sr-only">{done ? ', done' : ', to do'}</span>
                </p>
                {!done && (
                  <p className="text-ink-600 text-sm">
                    {hint}
                    {key === 'create' &&
                      ` Your first each week, if it isn’t a poll, earns a ${formatMoney(QUEST_DETAILS.MARKETS_CREATED.rewardAmount)} quest bonus.`}
                  </p>
                )}
              </div>
            </li>
          )
        })}
      </ol>
    </section>
  )
}

const NO_STEPS: StepKey[] = []

/**
 * Which done steps are fresh: done since this browser last showed the
 * list, so their checks draw themselves (decision Q34). Each shows fresh
 * once.
 */
function useFreshChecks(steps: Step[]) {
  const user = useUser()
  const [checked, setChecked, ready] = usePersistentLocalState<StepKey[] | undefined>(
    undefined,
    'get-started-checked-' + user?.id
  )
  // The checks shown before, as the list first found them.
  const [before, setBefore] = useState(ready ? (checked ?? NO_STEPS) : undefined)
  if (ready && before === undefined) setBefore(checked ?? NO_STEPS)

  const doneKeys = steps
    .filter((step) => step.done)
    .map((step) => step.key)
    .join(',')
  useEffect(() => {
    if (!ready || !doneKeys) return
    const done = doneKeys.split(',') as StepKey[]
    setChecked((previous) => {
      const all = uniq([...(previous ?? NO_STEPS), ...done])
      return all.length === previous?.length ? previous : all
    })
  }, [ready, doneKeys, setChecked])

  return (key: StepKey) => !!before && !before.includes(key)
}
