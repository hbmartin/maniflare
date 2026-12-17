import { AdjustmentsIcon, SearchIcon, XIcon } from '@heroicons/react/outline'
import clsx from 'clsx'
import { useRef, useState } from 'react'

import { InfoTip } from 'web/components/widgets/info-tip'
import { liquidityTiers } from 'common/tier'
import { formatMoney } from 'common/util/format'
import {
  CONTRACT_TYPES,
  FILTERS,
  SEARCH_SORT_OPTIONS,
  SearchParams,
} from 'web/components/search/search-filters'
import { useAPIGetter } from 'web/hooks/use-api-getter'

type Controls = {
  params: SearchParams
  update: (changes: Partial<SearchParams>) => void
  reset?: () => void
}

const initial = {
  f: 'open',
  s: 'newest',
  ct: 'ALL',
  hb: '0',
  tf: '',
  gids: '',
  li: '',
  t: undefined,
} as const
const views = ['Open', 'Closing soon', 'Following'] as const

export function MarketControls({
  title,
  params,
  update,
  reset,
  disabled,
}: Controls & { title: string; disabled: boolean }) {
  const search = useRef<HTMLInputElement>(null)
  const filters = useRef<HTMLButtonElement>(null)
  const [open, setOpen] = useState(false)
  const following = params.t === 'Following'
  const closing = !following && params.f === 'closing-week' && params.s === 'close-date'
  const directory = params.t === 'Users' || params.t === 'Topics'
  const active = following
    ? 'Following'
    : closing
      ? 'Closing soon'
      : params.f === 'open'
        ? 'Open'
        : undefined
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
    !closing && params.f !== 'open' && FILTERS.find((f) => f.value === params.f)?.label,
    !closing &&
      params.s !== 'newest' &&
      SEARCH_SORT_OPTIONS.find((s) => s.value === params.s)?.label,
    params.ct !== 'ALL' && CONTRACT_TYPES.find((c) => c.value === params.ct)?.label,
    params.hb === '1' && 'My bets',
    params.li && formatMoney(Number(params.li)) + '+',
  ].filter(Boolean)
  const filterActive = !following && (!!applied.length || !!topic)
  const close = () => {
    setOpen(false)
    filters.current?.focus({ preventScroll: true })
  }
  return (
    <fieldset disabled={disabled} className="bg-canvas-0 min-w-0 px-4 pt-1 sm:px-0 lg:pt-8">
      <div className="flex flex-wrap items-center gap-3 pb-2 sm:gap-5 sm:pb-3">
        <div className="flex items-center gap-1">
          <h1 className="text-ink-1000 text-[28px] font-bold leading-tight tracking-tight sm:text-[36px]">
            {title}
          </h1>
          {!directory && (
            <InfoTip title="Reading a chance">
              A 70% chance means you’d expect Yes about 7 times out of 10 in similar situations.
              Bets can move that estimate. A rise from 70% to 75% is 5 percentage points. For
              markets with several answers, the bars show the two leaders.
            </InfoTip>
          )}
        </div>
        {directory && (
          <button
            className="text-primary-700 ml-auto min-h-11 font-semibold sm:order-last"
            onClick={() => update({ t: undefined })}
          >
            Back to markets
          </button>
        )}
        <div className="flex w-full min-w-0 items-center gap-2 sm:ml-auto sm:w-auto sm:flex-1 sm:justify-end">
          <label className="bg-canvas-50 border-ink-200 focus-within:ring-primary-500 flex h-11 min-w-0 flex-1 items-center gap-2 rounded-xl border px-3 focus-within:ring-2 sm:max-w-[310px]">
            <SearchIcon aria-hidden className="text-ink-600 h-5 w-5 shrink-0" />
            <input
              ref={search}
              type="search"
              aria-label={'Search ' + title.toLowerCase()}
              placeholder={following ? 'Search followed markets' : 'Search ' + title.toLowerCase()}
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
                'flex h-11 min-w-11 items-center justify-center gap-2 rounded-xl border px-3 font-semibold',
                filterActive
                  ? 'text-primary-700 border-primary-500 bg-primary-50'
                  : 'text-ink-800 border-ink-200 hover:bg-ink-100'
              )}
            >
              <AdjustmentsIcon aria-hidden className="h-5 w-5" />
              <span className="hidden sm:inline">Filters</span>
            </button>
          )}
        </div>
      </div>
      {!directory && (
        <div className="flex justify-between gap-1 sm:mb-3 sm:justify-start sm:gap-8">
          {views.map((view) => (
            <button
              key={view}
              aria-pressed={active === view}
              className={clsx(
                'min-h-11 border-b-[3px] px-1 text-[16px] font-semibold transition-colors',
                active === view
                  ? 'text-primary-700 border-primary-500'
                  : 'text-ink-600 hover:text-ink-1000 border-transparent'
              )}
              onClick={() => {
                if (view === 'Following') update({ ...initial, t: 'Following', f: 'all' })
                else
                  update({
                    t: undefined,
                    ...(view === 'Closing soon'
                      ? { f: 'closing-week', s: 'close-date' }
                      : { f: 'open', s: 'newest' }),
                  })
              }}
            >
              {view}
            </button>
          ))}
        </div>
      )}
      {!directory && !following && filterActive && (
        <div className="border-ink-200 flex flex-wrap items-center gap-x-3 border-t py-1 text-sm">
          {topic && (
            <button
              aria-label={'Remove topic ' + topic}
              className="text-primary-700 inline-flex min-h-10 items-center gap-1 font-semibold wrap-anywhere"
              onClick={() => {
                update({ gids: '', tf: '' })
                search.current?.focus()
              }}
            >
              {topic} <XIcon aria-hidden className="h-4 w-4" />
            </button>
          )}
          {!!applied.length && (
            <>
              <span>{applied.join(' · ')}</span>
              <button
                className="text-primary-700 min-h-10 font-semibold"
                onClick={() => update(initial)}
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
      {closing && (
        <p className="text-ink-600 py-2 text-sm">Closing in the next 7 days, soonest first.</p>
      )}
      {open && <Filters params={params} update={update} reset={reset} close={close} />}
    </fieldset>
  )
}

function Filters({ params, update, reset, close: onClose }: Controls & { close: () => void }) {
  const dialog = useRef<HTMLDialogElement>(null)
  const close = () => {
    dialog.current?.close()
    onClose()
  }
  const [draft, setDraft] = useState(params)
  const { data } = useAPIGetter('search-groups', { type: 'lite', limit: 150, term: '' })
  const groups = data?.lite ?? []
  return (
    <dialog
      ref={(node) => {
        dialog.current = node
        if (node && !node.open) node.showModal()
      }}
      aria-labelledby="filters-title"
      onCancel={close}
      className="bg-canvas-0 text-ink-1000 m-auto max-h-[90dvh] w-[calc(100%-2rem)] max-w-lg rounded-2xl p-0 shadow-xl backdrop:bg-black/45"
    >
      <form
        onSubmit={(e) => {
          e.preventDefault()
          update(draft)
          close()
        }}
        className="flex flex-col gap-4 p-5"
      >
        <div className="flex items-center justify-between">
          <h2 id="filters-title" className="text-2xl font-bold">
            More filters
          </h2>
          <button
            type="button"
            onClick={close}
            aria-label="Close filters"
            className="hover:bg-ink-100 grid h-11 w-11 place-items-center rounded-full"
          >
            <XIcon aria-hidden className="h-5 w-5" />
          </button>
        </div>
        <div className="grid gap-3 sm:grid-cols-2">
          <Select
            label="Status"
            options={FILTERS}
            value={draft.f}
            change={(f) => setDraft({ ...draft, f })}
          />
          <Select
            label="Sort by"
            options={SEARCH_SORT_OPTIONS}
            value={draft.s}
            change={(s) => setDraft({ ...draft, s })}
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
        </div>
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
        <label className="flex min-h-10 items-center gap-2 font-semibold">
          <input
            type="checkbox"
            className="text-primary-500 h-5 w-5 rounded-sm"
            checked={draft.hb === '1'}
            onChange={(e) => setDraft({ ...draft, hb: e.target.checked ? '1' : '0' })}
          />
          Only markets I’ve bet on
        </label>
        <div className="border-ink-200 flex items-center justify-between gap-2 border-t pt-4">
          <button
            type="button"
            className="text-primary-700 min-h-11 font-semibold"
            onClick={() => {
              if (params.q) update(initial)
              else reset?.()
              close()
            }}
          >
            Clear filters
          </button>
          <button
            className="bg-primary-500 hover:bg-primary-600 min-h-11 rounded-xl px-5 font-semibold text-white"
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
