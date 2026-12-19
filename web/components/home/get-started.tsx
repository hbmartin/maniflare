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
  bet: { title: 'Place a bet', hint: 'Pick a market below and choose Yes or No.', stamp: '🎲' },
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

/**
 * Club initiation, the Get started checklist as a membership card: a new
 * Member's first steps, each punched with its stamp once done, with the quest
 * bonus for creating a market. Until every step is done it shows open on
 * wider screens and folded to one row, naming the next step, on a phone,
 * where the markets below come first. The Member can fold or open it, which
 * holds on every screen, or dismiss it.
 */
export function GetStarted(props: {
  steps: Step[]
  /** As the Member chose; unset, the width decides, in CSS. */
  folded: boolean | undefined
  onFold: (folded: boolean) => void
  onDismiss: () => void
}) {
  const { steps, folded, onFold, onDismiss } = props
  const done = steps.filter((step) => step.done).length
  const next = steps.find((step) => !step.done)
  const fresh = useFreshChecks(steps)
  const listId = useId()
  // With no choice, the server can't know the width: CSS folds it below
  // `sm`, and once hydrated the button says which it is.
  const byWidth = folded === undefined
  const wide = useIsWide(byWidth)
  const expanded = byWidth ? !!wide : !folded
  return (
    <section aria-labelledby="get-started-title" className="sticker punch-card px-4 py-1">
      <div className="flex items-center gap-3">
        <h2 className={clsx(SECTION_HEADING_CLASS, 'min-w-0 flex-1')}>
          <button
            type="button"
            aria-expanded={expanded}
            aria-controls={listId}
            onClick={() => onFold(expanded)}
            className="flex min-h-11 w-full min-w-0 items-center gap-x-2 text-left"
          >
            <span id="get-started-title" className="shrink-0">
              Club initiation
            </span>
            {/* The card's punches, in a row: done ones filled. */}
            <span aria-hidden className="flex shrink-0 gap-1">
              {steps.map((step) => (
                <span
                  key={step.key}
                  className={clsx(
                    'h-2.5 w-2.5 rounded-full border-2',
                    step.done ? 'bg-primary-700 border-primary-700' : 'border-ink-400'
                  )}
                />
              ))}
            </span>
            <span className="sr-only">
              {done} of {steps.length} done
            </span>
            {folded !== false && next && (
              <span
                className={clsx(
                  'text-ink-600 min-w-0 truncate text-sm font-normal',
                  byWidth && 'sm:hidden'
                )}
              >
                · Next: {STEPS[next.key].title.toLowerCase()}
              </span>
            )}
            <ChevronDownIcon
              aria-hidden
              className={clsx(
                'text-ink-600 ml-auto h-5 w-5 shrink-0',
                byWidth ? 'sm:rotate-180' : !folded && 'rotate-180'
              )}
            />
          </button>
        </h2>
        {folded !== true && (
          <button
            type="button"
            onClick={onDismiss}
            aria-label="Dismiss club initiation"
            className={clsx(
              'text-primary-700 min-h-11 shrink-0 text-sm font-semibold',
              byWidth && 'max-sm:hidden'
            )}
          >
            Dismiss
          </button>
        )}
      </div>
      <ol
        id={listId}
        hidden={folded === true}
        className={clsx('grid gap-x-6 pb-2 sm:grid-cols-2', byWidth && 'max-sm:hidden')}
      >
        {steps.map(({ key, done }) => {
          const { title, hint, href, stamp } = STEPS[key]
          return (
            <li key={key} className="flex items-start gap-3 py-1.5">
              <span aria-hidden className="punch relative shrink-0" data-done={done || undefined}>
                {done ? stamp : null}
                {done && fresh(key) && (
                  <DrawnCheck fresh className="absolute -bottom-1 -right-1 h-4 w-4" />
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

// Tailwind's `sm`: from here up an unchosen checklist shows open.
const WIDE_QUERY = '(min-width: 640px)'

/** Whether the screen is `sm` or wider, once hydrated; undefined before. */
function useIsWide(enabled: boolean) {
  const [wide, setWide] = useState<boolean>()
  useEffect(() => {
    if (!enabled) return
    const query = window.matchMedia(WIDE_QUERY)
    const update = () => setWide(query.matches)
    update()
    query.addEventListener?.('change', update)
    return () => query.removeEventListener?.('change', update)
  }, [enabled])
  return wide
}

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
