import type { CreateableOutcomeType } from 'common/contract'
import { marketTypes } from './create-contract-types'

export function ProminentTypeSelector(props: {
  currentType: CreateableOutcomeType | null
  onSelectType: (type: CreateableOutcomeType, shouldSumToOne: boolean) => void
}) {
  const { currentType, onSelectType } = props
  return (
    <fieldset>
      <legend className="text-ink-1000 mb-2 font-semibold">Answer format</legend>
      <div className="flex flex-wrap gap-2">
        {(Object.keys(marketTypes) as Array<keyof typeof marketTypes>).map((type) => (
          <label
            key={type}
            htmlFor={'type-' + type}
            className="border-ink-300 hover:border-primary-400 has-checked:bg-primary-50 has-checked:text-primary-700 has-checked:border-primary-500 has-focus-visible:outline-primary-500 inline-flex min-h-11 cursor-pointer items-center gap-2 rounded-lg border px-3 text-sm font-semibold has-focus-visible:outline-solid has-focus-visible:outline-2 has-focus-visible:outline-offset-2"
          >
            <input
              type="radio"
              id={'type-' + type}
              name="outcomeType"
              value={type}
              checked={type === currentType}
              className="text-primary-600 border-ink-400 bg-canvas-0 h-4 w-4 checked:border-transparent checked:bg-current"
              onChange={() => onSelectType(type, type !== 'DATE')}
            />
            {marketTypes[type].label}
          </label>
        ))}
      </div>
    </fieldset>
  )
}
