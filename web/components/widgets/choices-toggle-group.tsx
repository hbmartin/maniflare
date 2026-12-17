import { RadioGroup } from '@headlessui/react'
import clsx from 'clsx'
import { useRef } from 'react'

import { useSlidingIndicator } from 'web/components/motion/sliding-indicator'

// The one segmented control: a grey track, and the choice made raised on it.
// Colours only tint the choice made: teal for a YES choice, rose for a NO.
// Once the page runs, one raised pill slides between the choices instead.
const raised = 'aria-checked:bg-canvas-0 dark:aria-checked:bg-ink-200 aria-checked:shadow-sm'
const selectedClasses = {
  neutral: clsx(raised, 'aria-checked:text-ink-1000'),
  yes: clsx(raised, 'aria-checked:text-teal-700'),
  no: clsx(raised, 'aria-checked:text-scarlet-700'),
}

const colorTints = {
  'indigo-dark': 'neutral',
  indigo: 'neutral',
  gray: 'neutral',
  'light-gray': 'neutral',
  light: 'neutral',
  green: 'yes',
  'light-green': 'yes',
  red: 'no',
  'light-red': 'no',
} as const

export type ChoiceToggleColor = keyof typeof colorTints

const CHECKED = '[role="radio"][aria-checked="true"]'

export function ChoicesToggleGroup(props: {
  currentChoice: number | string | boolean | undefined
  choicesMap: { [key: string]: string | number | boolean }
  disabled?: boolean
  disabledOptions?: Array<string | number | boolean> //values
  setChoice: (val: number | string | boolean) => void
  onSameChoiceClick?: (val: number | string | boolean) => void
  color?: ChoiceToggleColor
  className?: string
  toggleClassName?: string
  /** Names the group for assistive tech: what the choices are choices of. */
  ariaLabel?: string
  children?: React.ReactNode
}) {
  const {
    currentChoice,
    setChoice,
    onSameChoiceClick,
    disabled,
    disabledOptions,
    choicesMap,
    color = 'indigo-dark',
    className,
    children,
    toggleClassName,
    ariaLabel,
  } = props
  const pill = useRef<HTMLSpanElement>(null)
  useSlidingIndicator(pill, CHECKED, String(currentChoice), true)

  return (
    <RadioGroup
      className={clsx(
        'bg-ink-100 relative inline-flex flex-row gap-0.5 rounded-lg p-0.5 text-sm',
        className,
        disabled && 'cursor-not-allowed! opacity-50'
      )}
      value={currentChoice}
      onChange={setChoice}
      disabled={disabled}
      aria-label={ariaLabel}
    >
      <span
        ref={pill}
        aria-hidden
        className="motion-indicator bg-canvas-0 dark:bg-ink-200 top-0 rounded-md shadow-sm"
      />
      {Object.entries(choicesMap).map(([choiceKey, choice]) => (
        <RadioGroup.Option
          key={choiceKey}
          value={choice}
          disabled={disabledOptions?.includes(choice)}
          onClick={() => {
            if (choice === currentChoice && onSameChoiceClick) {
              onSameChoiceClick(choice)
            }
          }}
          className={({ disabled }) =>
            clsx(
              disabled
                ? 'text-ink-400 cursor-not-allowed'
                : clsx(
                    'text-ink-700 hover:text-ink-1000 cursor-pointer',
                    selectedClasses[colorTints[color]]
                  ),
              'ring-primary-500 relative flex min-h-11 items-center justify-center rounded-md px-3 py-1.5 font-medium tabular-nums outline-hidden transition-colors focus-visible:ring-2 sm:min-h-9',
              toggleClassName
            )
          }
        >
          <RadioGroup.Label as="span">{choiceKey}</RadioGroup.Label>
        </RadioGroup.Option>
      ))}
      {children}
    </RadioGroup>
  )
}
