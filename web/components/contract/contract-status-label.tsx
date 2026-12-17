import { ArrowDownIcon, ArrowUpIcon, EyeSlashIcon } from '@heroicons/react/20/solid'
import clsx from 'clsx'
import { getDisplayProbability } from 'common/calculate'
import { Contract, dayProbChange } from 'common/contract'
import { getFormattedExpectedDate } from 'common/multi-date'
import { getFormattedExpectedValue } from 'common/multi-numeric'
import { getFormattedMappedValue, getMappedValue } from 'common/pseudo-numeric'
import { getFormattedNumberExpectedValue } from 'common/src/number'
import { formatMoney, formatPercentShort } from 'common/util/format'
import { ContractMinibar } from 'web/components/charts/minibar'
import { Row } from 'web/components/layout/row'
import { BinaryContractOutcomeLabel } from 'web/components/outcome-label'
import { Tooltip } from 'web/components/widgets/tooltip'
import { getTextColor } from 'web/components/contract/text-color'

export function isClosed(contract: Contract) {
  return !!contract.closeTime && contract.closeTime < Date.now() && !contract.isResolved
}

export function ContractStatusLabel(props: {
  contract: Contract
  showProbChange?: boolean
  chanceLabel?: boolean
  className?: string
  width?: string
}) {
  const { contract, showProbChange, chanceLabel, className, width } = props
  const probTextColor = getTextColor(contract)
  const { outcomeType } = contract

  switch (outcomeType) {
    case 'BINARY': {
      return contract.resolution ? (
        <span className={clsx(className, width)}>
          <BinaryContractOutcomeLabel contract={contract} resolution={contract.resolution} />
        </span>
      ) : (
        <span className={clsx(probTextColor, 'whitespace-nowrap', className)}>
          {formatPercentShort(getDisplayProbability(contract))}
          {showProbChange && !!dayProbChange(contract) && (
            <Tooltip text={`1-day change in chance`}>
              <Row
                className={clsx(
                  ' mx-1 mb-0.5 inline-flex items-center rounded-full px-1 align-middle text-xs',
                  contract.probChanges.day > 0
                    ? 'bg-teal-700/10 text-teal-700'
                    : 'text-scarlet-700 bg-scarlet-700/10'
                )}
              >
                {contract.probChanges.day > 0 ? (
                  <ArrowUpIcon className="mr-0.5 h-3 w-3" aria-hidden />
                ) : (
                  <ArrowDownIcon className="mr-0.5 h-3 w-3" aria-hidden />
                )}
                {dayProbChange(contract)}
              </Row>
            </Tooltip>
          )}
          {chanceLabel && <span className="text-sm font-normal"> chance</span>}
        </span>
      )
    }
    case 'STONK': {
      const val = getDisplayProbability(contract)
      return (
        <span className={clsx(probTextColor, className)}>
          {formatMoney(getMappedValue(contract, val))}
        </span>
      )
    }
    case 'PSEUDO_NUMERIC': {
      const val = getDisplayProbability(contract)
      return (
        <span className={clsx(probTextColor, className)}>
          {getFormattedMappedValue(contract, val)}
        </span>
      )
    }
    case 'NUMBER': {
      const val = getFormattedNumberExpectedValue(contract)
      return <span className={clsx(probTextColor, className)}>{val}</span>
    }
    case 'MULTI_NUMERIC': {
      const val = getFormattedExpectedValue(contract, false)
      const longVal = getFormattedExpectedValue(contract)
      return (
        <Tooltip text={longVal}>
          <span className={clsx(probTextColor, className)}>{val}</span>
        </Tooltip>
      )
    }
    case 'DATE': {
      const val = getFormattedExpectedDate(contract, false)
      const longVal = getFormattedExpectedDate(contract)
      return (
        <Tooltip text={longVal}>
          <span className={clsx(probTextColor, className)}>{val}</span>
        </Tooltip>
      )
    }
    case 'MULTIPLE_CHOICE': {
      return <ContractMinibar width={width} contract={contract} />
    }
    case 'QUADRATIC_FUNDING': {
      return <span>RAD</span>
    }
    case 'BOUNTIED_QUESTION': {
      return (
        <span
          className={clsx(className, contract.bountyLeft == 0 ? 'text-ink-500' : 'text-ink-900')}
        >
          {formatMoney(contract.bountyLeft ?? 0)}
          {chanceLabel && (
            <span
              className={clsx(
                'text-sm font-normal',
                contract.bountyLeft == 0 ? 'text-ink-300' : 'text-ink-500'
              )}
            >
              {' '}
              bounty
            </span>
          )}
        </span>
      )
    }
    case 'POLL': {
      return <span className="text-ink-600">Poll</span>
    }
    default:
      return <span>-</span>
  }
}

export function VisibilityIcon(props: {
  contract: Contract
  isLarge?: boolean
  className?: string
}) {
  const { contract, isLarge, className } = props
  const iconClassName = clsx(isLarge ? 'h-6 w-6' : 'h-4 w-4', 'inline', className)

  if (contract.visibility === 'unlisted')
    return (
      <Tooltip text="Not publicly discoverable & not eligible for leagues">
        <EyeSlashIcon className={iconClassName} />
      </Tooltip>
    )

  return <></>
}
