import { XMarkIcon } from '@heroicons/react/20/solid'
import { useId } from 'react'

import type { DisplayUser } from 'common/api/user-types'
import { MemberSearch } from 'web/components/admin/member-search'
import type { TxnFilters } from 'web/components/admin/txn-filters'
import { TXN_KIND_FILTERS, txnKindLabel } from 'web/components/admin/txn-kinds'
import { Button } from 'web/components/buttons/button'
import { Avatar } from 'web/components/widgets/avatar'

const FIELD_CLASS =
  'bg-canvas-0 text-ink-1000 ring-ink-300 hover:ring-ink-400 focus:ring-primary-500 h-11 rounded-md border-0 px-3 text-base ring-1 ring-inset focus:ring-2 sm:text-sm'

/** Admin → Transactions' filters: a Member, a kind and a span of days. */
export function TxnFiltersBar(props: {
  filters: TxnFilters
  /** The filtered Member, as the page found them. */
  member: DisplayUser | null
  onChange: (change: Partial<TxnFilters>) => void
}) {
  const { filters, member, onChange } = props
  const kindId = useId()
  const fromId = useId()
  const toId = useId()
  const filtered = !!(filters.member || filters.kind || filters.from || filters.to)

  return (
    <div className="flex flex-col gap-4">
      {filters.member ? (
        <div className="flex flex-col gap-1.5">
          <span className="text-ink-900 text-sm font-medium">Member</span>
          <span className="flex items-center gap-2">
            <Avatar
              username={member?.username}
              name={member?.name}
              userId={filters.member}
              avatarUrl={member?.avatarUrl}
              size="sm"
              noLink
            />
            <span className="font-medium">{member?.username ?? filters.member}</span>
            <Button
              color="gray-white"
              size="xs"
              aria-label={`Any member, instead of ${member?.username ?? 'this member'}`}
              onClick={() => onChange({ member: undefined })}
            >
              <XMarkIcon className="mr-1 h-4 w-4" aria-hidden />
              Any member
            </Button>
          </span>
        </div>
      ) : (
        <MemberSearch label="Member" onPick={(picked) => onChange({ member: picked.id })} />
      )}
      <div className="flex flex-wrap items-end gap-3">
        <div className="flex flex-col gap-1.5">
          <label htmlFor={kindId} className="text-ink-900 text-sm font-medium">
            Kind
          </label>
          <select
            id={kindId}
            value={filters.kind ?? ''}
            onChange={(e) => onChange({ kind: e.target.value || undefined })}
            className={FIELD_CLASS}
          >
            <option value="">All kinds</option>
            {/* A kind from an old link that the list doesn't offer still shows. */}
            {filters.kind && !TXN_KIND_FILTERS.includes(filters.kind as never) && (
              <option value={filters.kind}>{txnKindLabel(filters.kind)}</option>
            )}
            {TXN_KIND_FILTERS.map((kind) => (
              <option key={kind} value={kind}>
                {txnKindLabel(kind)}
              </option>
            ))}
          </select>
        </div>
        <div className="flex flex-col gap-1.5">
          <label htmlFor={fromId} className="text-ink-900 text-sm font-medium">
            From
          </label>
          <input
            id={fromId}
            type="date"
            value={filters.from ?? ''}
            max={filters.to}
            onChange={(e) => onChange({ from: e.target.value || undefined })}
            className={FIELD_CLASS}
          />
        </div>
        <div className="flex flex-col gap-1.5">
          <label htmlFor={toId} className="text-ink-900 text-sm font-medium">
            To
          </label>
          <input
            id={toId}
            type="date"
            value={filters.to ?? ''}
            min={filters.from}
            onChange={(e) => onChange({ to: e.target.value || undefined })}
            className={FIELD_CLASS}
          />
        </div>
        {filtered && (
          <Button
            color="gray-outline"
            className="min-h-11"
            onClick={() =>
              onChange({ member: undefined, kind: undefined, from: undefined, to: undefined })
            }
          >
            Clear filters
          </Button>
        )}
      </div>
    </div>
  )
}
