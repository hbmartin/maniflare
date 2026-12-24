import { ChevronDownIcon } from '@heroicons/react/20/solid'
import clsx from 'clsx'
import { ReactNode } from 'react'

export function DropdownPill(props: {
  color?: 'indigo' | 'gray' | 'light-gray'
  open: boolean
  children: ReactNode
  onClick?: () => void
  className?: string
}) {
  const color = props.color ?? 'gray'

  return (
    // eslint-disable-next-line jsx-a11y/click-events-have-key-events, jsx-a11y/no-static-element-interactions
    <div
      className={clsx(
        'flex cursor-pointer select-none flex-row items-center whitespace-nowrap rounded-full py-0.5 pl-3 pr-1 text-sm outline-hidden transition-colors',
        color === 'indigo'
          ? 'hover:bg-primary-solid-hover focus-visible:bg-primary-solid-hover bg-primary-solid text-on-primary'
          : color === 'light-gray'
            ? 'bg-ink-100 hover:bg-ink-200 text-ink-600 dark:bg-ink-300 dark:hover:bg-ink-400'
            : 'bg-ink-200 hover:bg-ink-300 text-ink-600 dark:bg-ink-300 dark:hover:bg-ink-400',
        props.className
      )}
      onClick={props.onClick}
    >
      {/* eslint-disable react/prop-types */}
      {props.children}
      <ChevronDownIcon
        className={clsx('h-4 w-4 transition-transform', props.open ? 'rotate-180' : '')}
      />
    </div>
  )
}
