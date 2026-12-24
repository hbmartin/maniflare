import clsx from 'clsx'
import { Switch } from '@headlessui/react'

/** An On/Off switch. On is always the accent's fill. */
export default function ShortToggle(props: {
  on: boolean
  setOn: (enabled: boolean) => void
  disabled?: boolean
  className?: string
  size?: 'sm'
  // Accessible name for the switch — it renders no visible text of its own.
  ariaLabel?: string
}) {
  const { on, size, setOn, disabled, className, ariaLabel } = props

  return (
    <Switch
      disabled={disabled}
      checked={on}
      onChange={setOn}
      aria-label={ariaLabel}
      className={clsx(
        'group relative inline-flex shrink-0 rounded-full border-2 border-transparent ring-offset-2 transition-colors duration-200 ease-in-out focus:outline-hidden focus:ring-2',
        'ring-primary-500 ring-offset-canvas-50',
        on ? 'bg-primary-control' : 'bg-ink-300',
        disabled ? 'cursor-not-allowed opacity-50' : 'cursor-pointer',
        size === 'sm' ? 'h-5 w-9' : 'h-6 w-11',
        className
      )}
    >
      <span
        aria-hidden="true"
        className={clsx(
          'pointer-events-none inline-block rounded-full bg-white ring-0 transition duration-200 ease-in-out',
          on
            ? size === 'sm'
              ? 'translate-x-4'
              : 'translate-x-5'
            : 'dark:bg-ink-600 translate-x-0',
          size === 'sm' ? 'h-4 w-4' : 'h-5 w-5'
        )}
      />
    </Switch>
  )
}
