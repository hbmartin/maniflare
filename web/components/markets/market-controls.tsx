import {
  AdjustmentsVerticalIcon,
  ChevronDownIcon,
  MagnifyingGlassIcon,
  XMarkIcon,
} from '@heroicons/react/24/outline'
import clsx from 'clsx'
import Link from 'next/link'
import { useEffect, useRef, useState } from 'react'

import { PageHeader } from 'web/components/layout/page-header'
import { InfoTip } from 'web/components/widgets/info-tip'
import { liquidityTiers } from 'common/tier'
import { formatMoney } from 'common/util/format'
import { CONTRACT_TYPES, FILTERS, SearchParams } from 'web/components/search/search-filters'
import { useAPIGetter } from 'web/hooks/use-api-getter'
import {
  activeView,
  chosenSort,
  clearFilters,
  hasStatusFilter,
  MARKET_VIEWS,
  sortOptions,
  startingSort,
  viewChange,
} from './market-views'

type Controls = {
  params: SearchParams
  update: (changes: Partial<SearchParams>) => void
}

type Reset = { reset?: () => void }

/** The page's heading, with what a chance means beside it on Markets. */
export function MarketsHeading({ title, directory }: { title: string; directory: boolean }) {
  return (
    <PageHeader title={title} className="px-4 pb-0 sm:px-0" tip={!directory && <ChanceTip />} />
  )
}

/** How to read a Chance, beside the Markets title. */
export function ChanceTip() {
  return (
    <InfoTip title="Reading a chance">
      A 70% chance means you’d expect Yes about 7 times out of 10 in similar situations. Bets can
      move that estimate. A rise from 70% to 75% is 5 percentage points. For markets with several
      answers, the bars show the two leaders.
      <Link
        href="/how-it-works#chance"
        prefetch={false}
        className="text-primary-700 mt-1 flex min-h-11 items-center font-semibold hover:underline"
      >
        Learn more<span className="sr-only"> about chances</span>
      </Link>
    </InfoTip>
  )
}

export function MarketControls({
  title,
  params,
  update,
  reset,
  disabled,
}: Controls & Reset & { title: string; disabled: boolean }) {
  const search = useRef<HTMLInputElement>(null)
  const filters = useRef<HTMLButtonElement>(null)
  const [open, setOpen] = useState(false)
  const following = params.t === 'Following'
  const directory = params.t === 'Users' || params.t === 'Topics'
  const active = activeView(params)
  const { data: selected } = useAPIGetter(
    'group/:slug',
    params.tf && !['followed', 'recent'].includes(params.tf) ? { slug: params.tf } : undefined
  )
  const topic =
    params.tf === 'followed'
      ? 'Followed topics'
      : params.tf === 'recent'
        ? 'Recently viewed'
        : (selected?.slug === params.tf && selected.name) ||
          params.tf.replace(/[-_]/g, ' ') ||
          (params.gids && 'Selected topics')
  const applied = [
    hasStatusFilter(params) && FILTERS.find((f) => f.value === params.f)?.label,
    params.ct !== 'ALL' && CONTRACT_TYPES.find((c) => c.value === params.ct)?.label,
    params.hb === '1' && 'My bets',
    params.li && formatMoney(Number(params.li)) + '+',
  ].filter(Boolean)
  const filterActive = !following && (!!applied.length || !!topic)
  // On a phone the sort sits in More filters, so one the Member chose shows
  // with the filters.
  const sort = chosenSort(params)
  const close = () => {
    setOpen(false)
    filters.current?.focus({ preventScroll: true })
  }
  // From 640px up the page pins all of this. On a phone the wrapper has no box
  // of its own, so only the tabs row, marked data-pinned, stays in view. What
  // is pinned wears the page's own paper, so it hides the cards that scroll
  // under it without showing as a box, and is a little wider than they are,
  // to hide their shadows too.
  return (
    <div className="club-paper max-sm:contents sm:-mx-2 sm:px-2">
      <fieldset disabled={disabled} className="min-w-0 px-4 pt-2 sm:px-0">
        <div className="flex flex-wrap items-center gap-3 pb-2 sm:gap-5 sm:pb-3">
          {directory && (
            <button
              className="text-primary-700 ml-auto min-h-11 font-semibold sm:order-last"
              onClick={() => update({ t: undefined })}
            >
              Back to markets
            </button>
          )}
          <div className="flex w-full min-w-0 items-center gap-2 sm:flex-1">
            <label className="bg-canvas-0 border-ink-1000 dark:border-ink-300 focus-within:ring-primary-500 flex h-11 min-w-0 flex-1 items-center gap-2 rounded-xl border-2 px-3 focus-within:ring-2">
              <MagnifyingGlassIcon aria-hidden className="text-ink-600 h-5 w-5 shrink-0" />
              <input
                ref={search}
                type="search"
                aria-label={'Search ' + title.toLowerCase()}
                placeholder={
                  following ? 'Search followed markets' : 'Search ' + title.toLowerCase()
                }
                inputMode="search"
                value={params.q}
                onChange={(e) => update({ q: e.target.value })}
                className="text-ink-1000 placeholder:text-ink-600 min-w-0 flex-1 border-0 bg-transparent p-0 text-base outline-hidden focus:ring-0"
              />
            </label>
            {!directory && !following && (
              <button
                ref={filters}
                aria-label="More filters"
                aria-haspopup="dialog"
                aria-expanded={open}
                onClick={() => setOpen(true)}
                className={clsx(
                  'flex h-11 min-w-11 items-center justify-center gap-2 rounded-xl border-2 px-3 font-semibold',
                  filterActive
                    ? 'text-primary-700 border-primary-500 bg-primary-50'
                    : clsx(
                        'text-ink-800 border-ink-1000 dark:border-ink-300 bg-canvas-0 hover:bg-ink-100',
                        sort &&
                          'max-sm:text-primary-700 max-sm:border-primary-500 max-sm:bg-primary-50'
                      )
                )}
              >
                <AdjustmentsVerticalIcon aria-hidden className="h-5 w-5" />
                <span className="hidden sm:inline">Filters</span>
              </button>
            )}
          </div>
        </div>
      </fieldset>
      {!directory && (
        <fieldset
          disabled={disabled}
          data-pinned
          className="club-paper sticky top-(--sticky-top) z-10 min-w-0 px-4 sm:static sm:z-auto sm:px-0"
        >
          <div className="flex items-center justify-between gap-2 sm:mb-3">
            <div className="flex min-w-0 gap-3 overflow-x-auto sm:gap-8">
              {MARKET_VIEWS.map((view) => (
                <button
                  key={view}
                  aria-pressed={active === view}
                  className={clsx(
                    'min-h-11 shrink-0 whitespace-nowrap border-b-[3px] text-[16px] font-semibold transition-colors',
                    active === view
                      ? 'text-primary-700 border-primary-500'
                      : 'text-ink-600 hover:text-ink-1000 border-transparent'
                  )}
                  onClick={() => update(viewChange(view))}
                >
                  {view}
                </button>
              ))}
            </div>
            {!following && <SortSelect params={params} update={update} />}
          </div>
        </fieldset>
      )}
      <fieldset disabled={disabled} className="min-w-0 px-4 sm:px-0">
        {!directory && !following && (filterActive || sort) && (
          <div
            className={clsx(
              'border-ink-200 flex flex-wrap items-center gap-x-3 border-t py-1 text-sm',
              !filterActive && 'sm:hidden'
            )}
          >
            {sort && (
              <button
                aria-label={'Remove sort ' + sort}
                className="text-primary-700 inline-flex min-h-10 items-center gap-1 font-semibold sm:hidden"
                onClick={() => update(startingSort(params))}
              >
                {sort} <XMarkIcon aria-hidden className="h-4 w-4" />
              </button>
            )}
            {topic && (
              <button
                aria-label={'Remove topic ' + topic}
                className="text-primary-700 inline-flex min-h-10 items-center gap-1 font-semibold wrap-anywhere"
                onClick={() => {
                  update({ gids: '', tf: '' })
                  search.current?.focus()
                }}
              >
                {topic} <XMarkIcon aria-hidden className="h-4 w-4" />
              </button>
            )}
            {!!applied.length && (
              <>
                <span>{applied.join(' · ')}</span>
                <button
                  className="text-primary-700 min-h-10 font-semibold"
                  onClick={() => update(clearFilters(params))}
                >
                  Clear filters
                </button>
              </>
            )}
          </div>
        )}
        {following && (
          <p className="text-ink-600 py-2 text-sm">
            Includes markets you follow by betting or commenting.
          </p>
        )}
        {active === 'Closing soon' && (
          <p className="text-ink-600 py-2 text-sm">Closing in the next 7 days.</p>
        )}
      </fieldset>
      {open && <Filters params={params} update={update} reset={reset} close={close} />}
    </div>
  )
}

/**
 * The list's order, shown as its name: "Newest ▾". Phones have it in More
 * filters. A select is as wide as its longest option, so it lies over a
 * hidden copy of the one chosen, which keeps the arrow beside the name.
 */
function SortSelect({ params, update }: Controls) {
  const options = sortOptions(params)
  return (
    <label className="text-ink-800 hover:text-ink-1000 relative hidden min-h-11 shrink-0 items-center text-[15px] font-semibold sm:inline-flex">
      <span className="sr-only">Sort by</span>
      <span aria-hidden className="invisible whitespace-nowrap pl-1 pr-6">
        {options.find((o) => o.value === params.s)?.label}
      </span>
      <select
        value={params.s}
        onChange={(e) => update({ s: e.target.value as SearchParams['s'] })}
        className="absolute inset-0 w-full cursor-pointer appearance-none border-0 bg-transparent bg-none py-0 pl-1 pr-6 text-[15px] font-semibold focus:ring-2"
      >
        {options.map((o) => (
          <option key={o.value} value={o.value}>
            {o.label}
          </option>
        ))}
      </select>
      <ChevronDownIcon aria-hidden className="pointer-events-none absolute right-0 h-4 w-4" />
    </label>
  )
}

function Filters({
  params,
  update,
  reset,
  close: onClose,
}: Controls & Reset & { close: () => void }) {
  const dialog = useRef<HTMLDialogElement>(null)
  const close = () => {
    dialog.current?.close()
    onClose()
  }
  const [draft, setDraft] = useState(params)
  // The sheet scrolls itself; the page behind it stays where it is.
  useEffect(() => {
    const html = document.documentElement
    const previous = html.style.overflow
    html.style.overflow = 'hidden'
    return () => {
      html.style.overflow = previous
    }
  }, [])
  const { data } = useAPIGetter('search-groups', { type: 'lite', limit: 150, term: '' })
  const groups = data?.lite ?? []
  return (
    // Phones and tablets: a sheet that sits on the bottom navigation, so Apply
    // is in reach above it. Wider: a dialog in the middle.
    <dialog
      ref={(node) => {
        dialog.current = node
        if (node && !node.open) node.showModal()
      }}
      aria-labelledby="filters-title"
      onCancel={close}
      className="bg-canvas-0 text-ink-1000 bottom-(--bottom-nav-height) top-auto m-0 max-h-[calc(100dvh-var(--bottom-nav-height)-1rem)] w-full max-w-none overflow-hidden rounded-t-2xl p-0 shadow-xl backdrop:bg-black/45 lg:inset-0 lg:m-auto lg:max-h-[90dvh] lg:w-[calc(100%-2rem)] lg:max-w-lg lg:rounded-2xl"
    >
      <form
        onSubmit={(e) => {
          e.preventDefault()
          update(draft)
          close()
        }}
        className="flex max-h-[inherit] flex-col"
      >
        <div className="flex items-center justify-between px-5 pt-4">
          <h2 id="filters-title" className="text-2xl font-bold">
            More filters
          </h2>
          <button
            type="button"
            onClick={close}
            aria-label="Close filters"
            className="hover:bg-ink-100 grid h-11 w-11 place-items-center rounded-full"
          >
            <XMarkIcon aria-hidden className="h-5 w-5" />
          </button>
        </div>
        <div className="flex min-h-0 flex-col gap-4 overflow-y-auto overscroll-contain px-5 py-4">
          <div className="grid gap-3 sm:grid-cols-2">
            {/* Wider screens show the sort beside the tabs. */}
            <div className="sm:hidden">
              <Select
                label="Sort by"
                options={sortOptions(draft)}
                value={draft.s}
                change={(s) => setDraft({ ...draft, s })}
              />
            </div>
            <Select
              label="Status"
              options={FILTERS}
              value={draft.f}
              change={(f) => setDraft({ ...draft, f })}
            />
            <Select
              label="Market type"
              options={CONTRACT_TYPES}
              value={draft.ct}
              change={(ct) => setDraft({ ...draft, ct })}
            />
            <Select
              label="Minimum liquidity"
              hint="Liquidity is the mana a market holds to take the other side of bets. With more liquidity, the same bet usually moves the chance less. Volume measures how much members have already bet."
              options={[
                { value: '', label: 'Any amount' },
                ...liquidityTiers.map((n) => ({ value: String(n), label: formatMoney(n) })),
              ]}
              value={draft.li}
              change={(li) => setDraft({ ...draft, li })}
            />
            <Select
              label="Topic"
              value={draft.gids ? 'selected' : draft.tf}
              change={(tf) => setDraft({ ...draft, tf, gids: '' })}
              options={[
                { value: '', label: 'All topics' },
                { value: 'followed', label: 'Followed topics' },
                { value: 'recent', label: 'Recently viewed' },
                ...(draft.gids ? [{ value: 'selected', label: 'Selected topics' }] : []),
                ...groups.map((g) => ({ label: g.name, value: g.slug })),
              ]}
            />
          </div>
          <label className="flex min-h-10 items-center gap-2 font-semibold">
            <input
              type="checkbox"
              className="text-primary-600 h-5 w-5 rounded-sm"
              checked={draft.hb === '1'}
              onChange={(e) => setDraft({ ...draft, hb: e.target.checked ? '1' : '0' })}
            />
            Only markets I’ve bet on
          </label>
        </div>
        <div className="border-ink-200 flex items-center justify-between gap-2 border-t px-5 py-3">
          <button
            type="button"
            className="text-primary-700 min-h-11 font-semibold"
            // Everything the dialog sets, Status included: back to Open.
            onClick={() => {
              if (params.q) update({ ...clearFilters(params), ...viewChange('Open') })
              else reset?.()
              close()
            }}
          >
            Clear filters
          </button>
          <button
            className="bg-primary-solid hover:bg-primary-solid-hover min-h-11 rounded-xl px-5 font-semibold text-on-primary"
            type="submit"
          >
            Apply filters
          </button>
        </div>
      </form>
    </dialog>
  )
}

function Select<T extends string>({
  label,
  hint,
  value,
  options,
  change,
}: {
  label: string
  hint?: string
  value: T
  options: readonly { value: string; label: string }[]
  change: (value: T) => void
}) {
  return (
    <div className="flex min-w-0 flex-col gap-1 font-semibold">
      <div>
        {label}
        {hint && (
          <InfoTip title={label} className="-my-1">
            {hint}
          </InfoTip>
        )}
      </div>
      <select
        aria-label={label}
        className="border-ink-200 bg-canvas-50 h-11 w-full rounded-lg border pl-3 text-base font-normal"
        value={value}
        onChange={(e) => change(e.target.value as T)}
      >
        {!options.some((o) => o.value === value) && <option value={value}>{value}</option>}
        {options.map((o) => (
          <option key={o.value} value={o.value}>
            {o.label}
          </option>
        ))}
      </select>
    </div>
  )
}
