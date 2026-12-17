import { XCircleIcon } from '@heroicons/react/20/solid'
import clsx from 'clsx'
import { Contract } from 'common/contract'
import { formatPercent, formatWithToken } from 'common/util/format'
import { useIsMobile } from 'web/hooks/use-is-mobile'
import { useDisplayUserById } from 'web/hooks/use-users'
import { MoneyDisplay } from 'web/components/bet/money-display'
import { Row } from 'web/components/layout/row'
import { OutcomeLabel } from 'web/components/outcome-label'
import { UserHovercard } from 'web/components/user/user-hovercard'
import { UserLink } from 'web/components/widgets/user-link'
import { roundThreadColor } from 'web/components/comments/comment-thread-style'
import { type Answer } from 'common/answer'

export const getBoughtMoney = (betAmount: number | undefined) => {
  let bought: string | undefined
  let money: string | undefined
  if (betAmount != undefined) {
    bought = betAmount >= 0 ? ' bought' : ' sold'
    money = formatWithToken({
      amount: Math.abs(betAmount),
      token: 'M$',
    })
  }
  return { bought, money }
}

export function ReplyToBetRow(props: {
  contract: Pick<Contract, 'outcomeType' | 'mechanism'>
  commenterIsBettor: boolean
  betOutcome: string
  betAmount: number
  bettorId?: string
  bettorUsername?: string
  betOrderAmount?: number
  betLimitProb?: number
  betAnswer?: Answer
  clearReply?: () => void
  /** An id for the bet's text, without the button that clears it. */
  textId?: string
}) {
  const {
    betOutcome,
    commenterIsBettor,
    betAmount,
    bettorUsername,
    bettorId,
    betAnswer,
    contract,
    clearReply,
    betLimitProb,
    betOrderAmount,
    textId,
  } = props
  const { bought, money } = getBoughtMoney(betAmount)
  const user = useDisplayUserById(bettorId)

  const isLimitBet = betOrderAmount !== undefined && betLimitProb !== undefined
  const isMobile = useIsMobile()
  return (
    <Row className="mb-1 ml-4 items-end pr-2 text-sm">
      <div
        className={clsx(
          roundThreadColor,
          '-mb-1 h-5 w-6 rounded-tl-xl border-2 border-b-0 border-r-0'
        )}
      />
      <div className="bg-canvas-50 text-ink-600 relative px-2 py-1">
        <Row
          id={textId}
          className={clsx('items-center gap-1', isLimitBet ? 'flex-wrap' : 'whitespace-nowrap')}
        >
          {!commenterIsBettor && bettorId && (
            <UserHovercard userId={bettorId}>
              <UserLink short={(isLimitBet || betAnswer) && isMobile} user={user} />
            </UserHovercard>
          )}
          {!commenterIsBettor && !bettorId && bettorUsername && (
            <UserLink
              short={(isLimitBet || betAnswer) && isMobile}
              user={{
                id: bettorUsername,
                username: bettorUsername,
              }}
            />
          )}
          {isLimitBet ? (
            <>
              {betAmount === betOrderAmount
                ? commenterIsBettor
                  ? 'Filled'
                  : 'filled'
                : commenterIsBettor
                  ? 'Opened'
                  : 'opened'}{' '}
              a
              <span className="text-ink-1000">
                <MoneyDisplay amount={betOrderAmount} />
              </span>
              <OutcomeLabel
                outcome={betOutcome || ''}
                answer={betAnswer}
                contract={contract}
                truncate="short"
              />{' '}
              limit order at {formatPercent(betLimitProb)}
            </>
          ) : (
            <>
              {bought}
              <span className="text-ink-1000">{money}</span>
              <OutcomeLabel
                outcome={betOutcome || ''}
                answer={betAnswer}
                contract={contract}
                truncate="short"
              />
            </>
          )}
        </Row>
        {/* Outside the text: a composer reads that text as what it replies to. */}
        {clearReply && (
          <button
            type="button"
            aria-label="Stop replying to this bet"
            onClick={clearReply}
            className={
              'bg-canvas-0 text-ink-500 hover:text-ink-600 absolute -right-2 -top-1.5 rounded-full'
            }
          >
            <XCircleIcon className="h-4 w-4" />
          </button>
        )}
      </div>
    </Row>
  )
}
