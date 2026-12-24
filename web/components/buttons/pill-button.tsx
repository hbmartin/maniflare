import clsx from 'clsx'
import { ReactNode } from 'react'

export function PillButton(props: {
  selected: boolean
  onSelect: () => void
  className?: string
  children: ReactNode
}) {
  const { children, selected, onSelect, className } = props

  return (
    <button
      className={clsx(
        'flex h-6 cursor-pointer select-none flex-row items-center whitespace-nowrap rounded-full px-2 text-sm outline-hidden',
        selected
          ? 'bg-primary-solid hover:bg-primary-solid-hover focus-visible:bg-primary-solid-hover text-on-primary'
          : 'bg-ink-200 hover:bg-ink-300 focus-visible:bg-ink-300 text-ink-600 dark:bg-ink-300 dark:hover:bg-ink-400',
        className
      )}
      onClick={onSelect}
    >
      {children}
    </button>
  )
}
