import { XCircleIcon } from '@heroicons/react/20/solid'
import clsx from 'clsx'
import { ReactNode } from 'react'

import { Row } from '../layout/row'
import { FILTERS, Filter } from 'web/components/search/search-filters'
import DropdownMenu from '../widgets/dropdown-menu'
import { getLabelFromValue } from './search-dropdown-helpers'
import { DropdownPill } from 'web/components/search/dropdown-pill'

export const minimalistIndigoSelectedClass =
  'bg-indigo-200 hover:bg-indigo-400 text-ink-600 dark:text-ink-800 dark:bg-indigo-900 dark:hover:bg-indigo-500'
export const unselectedClass =
  'bg-ink-100 hover:bg-indigo-300 text-ink-600 dark:bg-ink-300 dark:hover:bg-indigo-800'

export function FilterPill(props: {
  selected: boolean
  color?: 'gray' | 'minimalist-indigo'
  disabled?: boolean
  onSelect: () => void
  className?: string
  children: ReactNode
  ariaLabel?: string
  role?: string
}) {
  const { children, selected, onSelect, className, color, disabled } = props

  return (
    <button
      type="button"
      disabled={disabled}
      aria-label={props.ariaLabel}
      aria-pressed={props.role ? undefined : selected}
      role={props.role as any}
      aria-checked={props.role === 'radio' ? selected : undefined}
      className={clsx(
        'flex shrink-0 select-none flex-row items-center whitespace-nowrap rounded-full px-3 py-0.5 text-sm outline-hidden transition-colors',
        disabled ? 'cursor-not-allowed opacity-50' : 'cursor-pointer',
        color === 'gray' && selected
          ? 'bg-ink-300 hover:bg-ink-400 text-ink-600 dark:text-ink-800 dark:bg-ink-500 dark:hover:bg-ink-500'
          : color === 'minimalist-indigo' && selected
            ? minimalistIndigoSelectedClass
            : selected
              ? 'hover:bg-primary-solid-hover focus-visible:bg-primary-solid-hover bg-primary-500 text-white'
              : unselectedClass,
        className
      )}
      onClick={onSelect}
    >
      {children}
    </button>
  )
}

export function AdditionalFilterPill(props: {
  className?: string
  children: ReactNode
  onXClick: () => void
}) {
  const { children, className, onXClick } = props

  return (
    <Row
      className={clsx(
        'relative select-none items-center gap-1 whitespace-nowrap rounded-full py-0.5 pl-2 pr-1 text-sm outline-hidden transition-colors',
        'bg-primary-500 text-white',
        className
      )}
    >
      {children}
      <button
        type="button"
        aria-label="Remove filter"
        className="text-ink-200 dark:text-ink-800 cursor-pointer rounded-full transition-colors hover:text-white dark:hover:text-white"
        onClick={onXClick}
      >
        <XCircleIcon className="h-4 w-4 " />
      </button>
    </Row>
  )
}

export function FilterDropdownPill(props: {
  selectFilter: (selection: Filter) => void
  currentFilter: Filter
}) {
  const { selectFilter, currentFilter } = props
  // Remove the closing-month filter from the list while it's in its own button
  const currentFilterLabel =
    // currentFilter === 'closing-month' ? getLabelFromValue(FILTERS, 'open') :
    getLabelFromValue(FILTERS, currentFilter)

  return (
    <DropdownMenu
      withinOverflowContainer
      items={FILTERS.map((filter) => {
        return {
          name: filter.label,
          onClick: () => selectFilter(filter.value),
        }
      })}
      buttonContent={(open) => (
        <DropdownPill color={'light-gray'} open={open}>
          {currentFilterLabel}
        </DropdownPill>
      )}
      selectedItemName={currentFilterLabel}
      closeOnClick
    />
  )
}
