import { XMarkIcon } from '@heroicons/react/20/solid'
import clsx from 'clsx'
import { MANA_MIN_BET } from 'common/economy'
import { ENV_CONFIG } from 'common/envs/constants'
import { formatWithToken, InputTokenType } from 'common/util/format'
import { ReactNode, useEffect, useState } from 'react'
import { useUser } from 'web/hooks/use-user'
import { ManaCoin } from 'web/public/custom-components/manaCoin'
import { BetSlider } from '../bet/bet-slider'
import { Col } from '../layout/col'
import { Row } from '../layout/row'
import { Input } from './input'
import { LiveRegion } from './live-region'
import { SliderColor } from './slider'
import { useCurrentPortfolio } from 'web/hooks/use-portfolio-history'
import { buildArray } from 'common/util/array'

export function AmountInput(
  props: {
    amount: number | undefined
    onChangeAmount: (newAmount: number | undefined) => void
    error?: boolean
    label?: any
    disabled?: boolean
    className?: string
    inputClassName?: string
    inputStyle?: React.CSSProperties
    // Needed to focus the amount input
    inputRef?: React.MutableRefObject<any>
    quickAddMoreButton?: ReactNode
    allowFloat?: boolean
    allowNegative?: boolean
    disableClearButton?: boolean
    ariaLabel?: string
  } & React.JSX.IntrinsicElements['input']
) {
  const {
    amount,
    onChangeAmount,
    error,
    label = ENV_CONFIG.moneyMoniker,
    disabled,
    className,
    inputClassName,
    inputStyle,
    inputRef,
    quickAddMoreButton,
    allowNegative,
    disableClearButton,
    ariaLabel,
    ...rest
  } = props

  const [amountString, setAmountString] = useState(formatAmountString(amount))

  const allowFloat = !!props.allowFloat

  function formatAmountString(amount: number | undefined) {
    return amount?.toString() ?? ''
  }

  const parse = allowFloat ? parseFloat : parseInt

  const bannedChars = new RegExp(`[^\\d${allowFloat && '.'}${allowNegative && '-'}]`, 'g')

  useEffect(() => {
    if (amount !== parse(amountString)) setAmountString(formatAmountString(amount))
  }, [amount])

  const onAmountChange = (str: string) => {
    const s = str.replace(bannedChars, '')
    if (s !== amountString) {
      setAmountString(s)
      const amount = parse(s)
      const isInvalid = !s || isNaN(amount)
      onChangeAmount(isInvalid ? undefined : amount)
    }
  }

  return (
    <Col className={clsx('relative', className)}>
      <Row className={clsx('relative', disableClearButton ? 'w-full' : 'w-fit')}>
        <Input
          {...rest}
          aria-label={ariaLabel ?? 'Bet amount'}
          className={clsx(
            label && 'pl-9',
            'text-lg [--editable-font-size:theme(fontSize.lg.0)]',
            inputClassName
          )}
          style={inputStyle}
          ref={inputRef}
          type={allowFloat ? 'number' : 'text'}
          inputMode={allowFloat ? 'decimal' : 'numeric'}
          placeholder="0"
          maxLength={16}
          step={0.01}
          value={amountString}
          error={error}
          disabled={disabled}
          onChange={(e) => onAmountChange(e.target.value)}
          onBlur={(e) => {
            setAmountString(amount?.toString() ?? '')
            props.onBlur?.(e)
          }}
          onKeyDown={(e) => {
            if (e.key === 'ArrowUp') {
              onChangeAmount((amount ?? 0) + 5)
            } else if (e.key === 'ArrowDown') {
              onChangeAmount(Math.max(0, (amount ?? 0) - 5))
            }
          }}
          min={allowFloat ? 0 : 1}
        />
        {quickAddMoreButton
          ? quickAddMoreButton
          : !disableClearButton &&
            amount !== undefined && (
              <button
                type="button"
                aria-label="Clear bet amount"
                className="text-ink-400 hover:text-ink-500 active:text-ink-500 absolute right-4 top-1/2 -translate-y-1/2"
                onClick={() => onChangeAmount(undefined)}
              >
                <XMarkIcon className="h-4 w-4" />
              </button>
            )}
      </Row>
      {label && (
        <span className="text-ink-400 absolute top-1/2 my-auto ml-2 -translate-y-1/2">{label}</span>
      )}
    </Col>
  )
}

export function BuyAmountInput(props: {
  amount: number | undefined
  onChange: (newAmount: number | undefined) => void
  error: string | undefined
  setError: (error: string | undefined) => void
  minimumAmount?: number
  maximumAmount?: number
  disabled?: boolean
  showBalance?: boolean
  parentClassName?: string
  binaryOutcome?: 'YES' | 'NO'
  showSlider?: boolean
  discloseTools?: boolean
  showSliderMarks?: boolean
  className?: string
  inputClassName?: string
  // Needed to focus the amount input
  inputRef?: React.MutableRefObject<any>
  disregardUserBalance?: boolean
  quickButtonAmountSize?: 'large' | 'small'
  disableQuickButtons?: boolean
  token?: InputTokenType
  sliderColor?: SliderColor
  fieldLabel?: string
  compact?: boolean
}) {
  const {
    amount,
    onChange,
    error,
    setError,
    disabled,
    binaryOutcome,
    showBalance,
    showSlider,
    discloseTools,
    showSliderMarks,
    parentClassName,
    className,
    inputClassName,
    minimumAmount,
    inputRef,
    maximumAmount,
    disregardUserBalance,
    quickButtonAmountSize,
    disableQuickButtons,
    token = 'M$',
    sliderColor,
    fieldLabel = 'Bet amount',
    compact = false,
  } = props
  const user = useUser()

  // Check for errors.
  useEffect(() => {
    if (
      !disregardUserBalance &&
      user &&
      token === 'M$' &&
      (user.balance < (amount ?? 0) || user.balance < MANA_MIN_BET)
    ) {
      setError('Insufficient balance')
    } else if (amount !== undefined) {
      if (minimumAmount != undefined && amount < minimumAmount) {
        setError('Minimum amount: ' + formatWithToken({ amount: minimumAmount, token: token }))
      } else if (maximumAmount != undefined && amount > maximumAmount) {
        setError('Maximum amount: ' + formatWithToken({ amount: maximumAmount, token: token }))
      } else {
        setError(undefined)
      }
    } else {
      setError(undefined)
    }
  }, [amount, user, minimumAmount, maximumAmount, disregardUserBalance, token])

  const portfolio = useCurrentPortfolio(user?.id)
  const hasLotsOfMoney = !!portfolio && portfolio.balance + portfolio.investmentValue > 10000

  const amountWithDefault = amount ?? 0

  const incrementBy = (increment: number) => {
    const newAmount = amountWithDefault + increment
    if (newAmount <= 0) onChange(undefined)
    else if (amountWithDefault < increment) onChange(increment)
    else onChange(newAmount)
  }
  const useSmallIncrements = quickButtonAmountSize === 'small' || !hasLotsOfMoney
  const useLargeIncrements = quickButtonAmountSize === 'large'

  const incrementValues = [50, 250, 1000].map((v) =>
    useSmallIncrements ? v / 5 : useLargeIncrements ? v * 10 : v
  )

  const values = buildArray(-incrementValues[0], incrementValues[0], incrementValues[1])
  const incrementButtonsClassName =
    'hover:bg-ink-200 bg-canvas-100 rounded-md px-2 sm:px-3 py-1.5 text-sm'
  const shortcuts = !disableQuickButtons && (
    <Row
      className={clsx(
        'gap-1.5 sm:gap-2',
        !discloseTools && (compact ? 'absolute right-2 top-2' : 'absolute right-2 top-3.5')
      )}
    >
      {values.map((v) => (
        <button
          type="button"
          aria-label={
            v > 0
              ? `Increase ${fieldLabel.toLowerCase()} by ${v}`
              : `Decrease ${fieldLabel.toLowerCase()} by ${Math.abs(v)}`
          }
          className={incrementButtonsClassName}
          key={v}
          onClick={() => incrementBy(v)}
        >
          {v > 0 ? `+${v}` : v}
        </button>
      ))}
    </Row>
  )
  const slider = showSlider && (
    <BetSlider
      className={compact ? 'mt-2' : 'mt-3'}
      amount={amount}
      onAmountChange={onChange}
      binaryOutcome={binaryOutcome}
      disabled={disabled}
      smallAmounts={!hasLotsOfMoney}
      token={token}
      sliderColor={sliderColor}
      ariaLabel={fieldLabel}
      showMarks={showSliderMarks}
    />
  )
  return (
    <>
      <Col className={clsx('relative w-full max-w-[350px]', parentClassName)}>
        <LiveRegion
          message={amount == undefined ? '' : `${fieldLabel} ${formatWithToken({ amount, token })}`}
        />
        <AmountInput
          className={className}
          inputClassName={clsx('w-full text-xl!', compact ? 'h-12' : 'h-[60px]', inputClassName)}
          label={<ManaCoin />}
          amount={amount}
          onChangeAmount={onChange}
          error={!!error}
          allowFloat={false}
          disabled={disabled}
          inputRef={inputRef}
          disableClearButton={!disableQuickButtons && !discloseTools}
          ariaLabel={fieldLabel}
        />
        {discloseTools && (shortcuts || slider) ? (
          <details>
            <summary className="text-primary-700 min-h-10 cursor-pointer py-2 text-sm font-semibold">
              Amount shortcuts
            </summary>
            {shortcuts}
            {slider}
          </details>
        ) : (
          <>
            {shortcuts}
            {slider}
          </>
        )}
        {error ? (
          <div className="text-error mt-2 flex-wrap text-sm" role="alert">
            {error === 'Insufficient balance' ? 'Your balance is too low.' : error}
          </div>
        ) : (
          showBalance &&
          user && (
            <div className="text-ink-500 mt-4 whitespace-nowrap text-sm">
              Balance{' '}
              <span className="text-ink-800">
                {formatWithToken({ amount: user.balance, token: token })}
              </span>
            </div>
          )
        )}
      </Col>
    </>
  )
}
