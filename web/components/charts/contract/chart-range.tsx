import { ChoicesToggleGroup } from 'web/components/widgets/choices-toggle-group'

// How much of a market's life its chart shows. 'custom': the Member zoomed in
// by hand, and no range is picked.
export type ChartRange = 'daily' | 'weekly' | 'monthly' | 'allTime' | 'custom'

const RANGES: { [label: string]: ChartRange } = {
  '1D': 'daily',
  '1W': 'weekly',
  '1M': 'monthly',
  All: 'allTime',
}

// The market chart's one range control: 1D · 1W · 1M · All.
export function ChartRangeControl(props: {
  range: ChartRange
  setRange: (range: ChartRange) => void
}) {
  const { range, setRange } = props
  return (
    <ChoicesToggleGroup
      ariaLabel="Chart range"
      currentChoice={range}
      choicesMap={RANGES}
      setChoice={(choice) => setRange(choice as ChartRange)}
      toggleClassName="min-h-11 min-w-11 justify-center tabular-nums"
    />
  )
}
