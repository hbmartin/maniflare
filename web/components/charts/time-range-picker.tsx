import clsx from 'clsx'
import { Period, periodDurations } from 'common/period'
import { ChoicesToggleGroup, ChoiceToggleColor } from '../widgets/choices-toggle-group'
const labels: { [label: string]: Period } = {
  '1H': '1hour',
  '6H': '6hour',
  '1D': 'daily',
  '1W': 'weekly',
  '1M': 'monthly',
  All: 'allTime',
}
export const TimeRangePicker = (props: {
  currentTimePeriod: Period | 'custom'
  setCurrentTimePeriod: (period: Period) => void
  /** milliseconds */
  maxRange?: number
  color?: ChoiceToggleColor
  disabled?: boolean
  className?: string
  toggleClassName?: string
  ignoreLabels?: string[]
  availableOnly?: boolean
}) => {
  const {
    currentTimePeriod,
    setCurrentTimePeriod,
    maxRange,
    color,
    disabled,
    className,
    toggleClassName,
    ignoreLabels,
  } = props

  const filteredLabels = { ...labels }

  // Filter out labels that should be ignored
  if (ignoreLabels && ignoreLabels.length > 0) {
    for (const label of ignoreLabels) {
      delete filteredLabels[label]
    }
  }

  const disabledOptions = !maxRange
    ? undefined
    : Object.values(filteredLabels).filter(
        (period) => period !== 'allTime' && periodDurations[period] > maxRange
      )

  if (props.availableOnly) {
    for (const [label, period] of Object.entries(filteredLabels)) {
      if (disabledOptions?.includes(period)) delete filteredLabels[label]
    }
    if (Object.keys(filteredLabels).length === 1 && currentTimePeriod === 'allTime') return null
  }

  return (
    <ChoicesToggleGroup
      ariaLabel="Chart time range"
      currentChoice={currentTimePeriod}
      choicesMap={filteredLabels}
      setChoice={setCurrentTimePeriod as any}
      disabled={disabled}
      disabledOptions={disabledOptions}
      color={color}
      className={clsx(
        'shadow-none!',
        props.availableOnly && 'max-w-full flex-wrap gap-1!',
        className
      )}
      toggleClassName={clsx(
        'py-1 px-1!',
        props.availableOnly && 'min-h-11 min-w-11 justify-center motion-reduce:transition-none',
        toggleClassName
      )}
    />
  )
}
