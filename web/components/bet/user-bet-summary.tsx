import dynamic from 'next/dynamic'
import clsx from 'clsx'

import { getProbability } from 'common/calculate'
import {
  Contract,
  CPMMContract,
  CPMMMultiContract,
  getMainBinaryMCAnswer,
  isBinaryMulti,
  isMultiCpmm,
} from 'common/contract'
import { ContractMetric, getMaxSharesOutcome } from 'common/contract-metric'
import { noFees } from 'common/fees'
import { User } from 'common/user'
import { formatPercent } from 'common/util/format'
import { useState } from 'react'
import { VersusSellRows } from 'web/components/answers/answer-components'
import { getVersusAnswers, getVersusShares } from 'common/versus'
import { SellRow, type SellQuoteStatus } from 'web/components/bet/sell-row'
import { useAdmin } from 'web/hooks/use-admin'
import { useAllSavedContractMetrics } from 'web/hooks/use-saved-contract-metrics'
import { useUser } from 'web/hooks/use-user'
import { useDisplayUserById } from 'web/hooks/use-users'
import { Button } from '../buttons/button'
import { getWinningTweet, TweetButton } from '../buttons/tweet-button'
import { getPseudonym } from 'web/components/charts/contract/answer-colors'
import { Col } from '../layout/col'
import { Row } from '../layout/row'
import { NoLabel, YesLabel } from '../outcome-label'
import { ProfitBadge } from '../profit-badge'
import { InfoTip } from '../widgets/info-tip'
import { ModActionBadge } from '../moderation/mod-action'
import { MoneyDisplay } from './money-display'
import { SellSharesModal } from './sell-row'
import { ShareBetModal } from '../contract/market-dialogs'

// Only a number market's position shows it, and its chart brings d3 with it.
const MultiNumericSellPanel = dynamic(() =>
  import('web/components/answers/numeric-sell-panel').then((m) => m.MultiNumericSellPanel)
)

type BetsSummaryProps = {
  answerMetrics?: ContractMetric[]
  contract: Contract
  metric: ContractMetric
  areYourBets: boolean
  className?: string
  includeSellButton?: User | null | undefined
  // The market page shares from its header, not beside the position.
  hideShare?: boolean
  sellQuote?: { status: SellQuoteStatus; refresh: () => void }
}

export function BetsSummary(props: BetsSummaryProps) {
  if (props.metric.invested === 0 && props.metric.profit === 0) return null
  // Profile rows only have summary metrics. A two-answer position may be
  // stored against either answer so it needs both rows for a share receipt.
  if (props.areYourBets && !props.answerMetrics && isBinaryMulti(props.contract))
    return <VersusSummary {...props} />
  return <PositionSummary {...props} />
}

function VersusSummary(props: BetsSummaryProps) {
  const answerMetrics = useAllSavedContractMetrics(props.contract)
  return <PositionSummary {...props} answerMetrics={answerMetrics} />
}

function PositionSummary(props: BetsSummaryProps) {
  const { contract, metric, className, includeSellButton, areYourBets, hideShare } = props
  const { resolution, outcomeType } = contract
  const [showShareModal, setShowShareModal] = useState(false)
  const [showAdminSellModal, setShowAdminSellModal] = useState(false)

  const { payout, invested, totalShares = {}, profit, profitPercent } = metric

  const maxSharesOutcome = getMaxSharesOutcome(metric)
  const yesWinnings = totalShares.YES ?? 0
  const noWinnings = totalShares.NO ?? 0

  const position = yesWinnings - noWinnings
  const exampleOutcome = position < 0 ? 'NO' : 'YES'

  const isBinary = outcomeType === 'BINARY'
  const isStonk = outcomeType === 'STONK'
  const mainBinaryMCAnswer = getMainBinaryMCAnswer(contract)
  // On a versus market the summary metric adds up YES shares on both answers,
  // which back opposite sides. Derive the position from the per-answer
  // metrics instead, relative to the main answer.
  const versusAnswers = getVersusAnswers(contract)
  const versusShares =
    versusAnswers && areYourBets ? getVersusShares(contract, props.answerMetrics) : undefined
  const versusWinAmount = versusShares
    ? versusShares.sharesOutcome === 'NO'
      ? versusShares.noShares
      : versusShares.yesShares
    : 0
  const prob = contract.mechanism === 'cpmm-1' ? getProbability(contract) : 0
  const expectation = prob * yesWinnings + (1 - prob) * noWinnings
  const user = useUser()
  const isAdmin = useAdmin()
  const otherUser = useDisplayUserById(areYourBets ? undefined : metric.userId)
  const bettor = areYourBets ? user : otherUser

  const avgPrice = maxSharesOutcome ? metric.invested / metric.totalShares[maxSharesOutcome] : 0

  return (
    <Col className={clsx(className)}>
      <Row className={clsx('flex-wrap items-center gap-4 sm:gap-6')}>
        {resolution ? (
          <Col>
            <div className="text-ink-500 text-sm">Payout</div>
            <div className="whitespace-nowrap">
              <MoneyDisplay amount={payout} /> <ProfitBadge profitPercent={profitPercent} />
            </div>
          </Col>
        ) : (
          <Row className={'items-end gap-1'}>
            {isStonk ? (
              <Col>
                <Col>
                  <div className="text-ink-500 whitespace-nowrap text-sm">
                    Value
                    <InfoTip title="Stock value" className="-my-1">
                      What these shares are worth at the stock’s current value. Selling can move it.
                    </InfoTip>
                  </div>
                  <div className="whitespace-nowrap">
                    <MoneyDisplay amount={expectation} />
                  </div>
                </Col>
              </Col>
            ) : isBinary ? (
              <Col>
                <div className="text-ink-500 whitespace-nowrap text-sm">
                  Payout{' '}
                  <InfoTip title="Payout" className="-my-1">
                    {areYourBets ? 'You’ll get ' : 'They’ll get '}
                    <MoneyDisplay amount={Math.abs(position)} /> if the result is {exampleOutcome}{' '}
                    and <MoneyDisplay amount={0} /> for the opposite result.
                  </InfoTip>
                </div>
                <div className="whitespace-nowrap">
                  {position > 1e-7 ? (
                    <>
                      <MoneyDisplay amount={position} /> on <YesLabel />
                    </>
                  ) : position < -1e-7 ? (
                    <>
                      <MoneyDisplay amount={-position} /> on <NoLabel />
                    </>
                  ) : (
                    '——'
                  )}
                </div>
              </Col>
            ) : (
              <Col className="hidden sm:inline">
                <div className="text-ink-500 whitespace-nowrap text-sm">
                  Value now{' '}
                  <InfoTip title="Value now" className="-my-1">
                    What these shares are worth at the current chance. For example, 10 Yes shares at
                    a 70% chance are worth about Ṁ7. Selling can move the chance.
                  </InfoTip>
                </div>
                <div className="whitespace-nowrap">
                  <MoneyDisplay amount={payout} />
                </div>
              </Col>
            )}
          </Row>
        )}

        <Row className="gap-4 sm:contents">
          <Col>
            <div className="text-ink-500 whitespace-nowrap text-sm">
              Spent{' '}
              <InfoTip title="Spent" className="-my-1">
                This is the average paid for each share multiplied by the number of shares still
                held.
              </InfoTip>
            </div>
            <div className="whitespace-nowrap">
              <MoneyDisplay amount={invested} />
            </div>
          </Col>

          <Col>
            <div className="text-ink-500 whitespace-nowrap text-sm">
              Profit{' '}
              <InfoTip title="Profit" className="-my-1">
                This includes gains and losses from past sales and the estimated value of shares
                still held. The total can change until the market settles.
              </InfoTip>
            </div>
            <div className="whitespace-nowrap">
              <MoneyDisplay amount={profit} />
              <ProfitBadge profitPercent={profitPercent} round={true} />
            </div>
          </Col>
        </Row>

        {isBinary && !resolution && (
          <Col className="hidden sm:inline">
            <div className="text-ink-500 whitespace-nowrap text-sm">
              Value now{' '}
              <InfoTip title="Value now" className="-my-1">
                What these shares are worth at the current chance. For example, 10 Yes shares at a
                70% chance are worth about Ṁ7. Selling can move the chance.
              </InfoTip>
            </div>
            <div className="whitespace-nowrap">
              <MoneyDisplay amount={expectation} />
            </div>
          </Col>
        )}

        {includeSellButton &&
          !resolution &&
          !(contract.creatorBannedFromBetting && includeSellButton.id === contract.creatorId) &&
          (!isMultiCpmm(contract) || isBinaryMulti(contract)) && (
            <Row className="items-center gap-2">
              <SellRow
                metric={metric}
                contract={contract as CPMMContract}
                user={includeSellButton}
                hideStatus={true}
                quote={props.sellQuote}
              />
              {!hideShare && maxSharesOutcome && (yesWinnings > 1 || noWinnings > 1) && (
                <Button
                  className="py-1!"
                  size="xs"
                  color="gray-outline"
                  onClick={() => setShowShareModal(true)}
                >
                  Share
                </Button>
              )}
            </Row>
          )}

        {/* Share modal - button is now in the Sell/Loan row */}
        {showShareModal && bettor && maxSharesOutcome && (
          <ShareBetModal
            open={showShareModal}
            setOpen={setShowShareModal}
            questionText={contract.question}
            outcome={mainBinaryMCAnswer ? 'YES' : maxSharesOutcome}
            answer={
              versusShares && versusAnswers
                ? (versusShares.sharesOutcome === 'NO' ? versusAnswers.other : versusAnswers.main)
                    .text
                : getPseudonym(contract)?.[maxSharesOutcome as 'YES' | 'NO']?.pseudonymName
            }
            avgPrice={formatPercent(
              versusShares
                ? versusWinAmount > 0
                  ? metric.invested / versusWinAmount
                  : 0
                : maxSharesOutcome === 'YES'
                  ? avgPrice
                  : 1 - avgPrice
            )}
            betAmount={metric.invested}
            winAmount={versusShares ? versusWinAmount : metric.totalShares[maxSharesOutcome]}
            resolution={resolution}
            profit={metric.profit}
            bettor={{
              id: bettor.id,
              name: bettor.name,
              username: bettor.username,
              avatarUrl: bettor.avatarUrl,
            }}
          />
        )}
        {/* Admin sell button - only show for admins viewing other users' bets */}
        {isAdmin &&
          user &&
          bettor &&
          !areYourBets &&
          !resolution &&
          maxSharesOutcome &&
          (yesWinnings > 1 || noWinnings > 1) &&
          contract.mechanism === 'cpmm-1' && (
            <>
              <Button
                className="h-10"
                size={'lg'}
                color={'gray-outline'}
                onClick={() => setShowAdminSellModal(true)}
              >
                <ModActionBadge admin className="mr-1" />
                Admin sell
              </Button>
              {showAdminSellModal && (
                <SellSharesModal
                  contract={{
                    ...(contract as CPMMContract),
                    collectedFees: (contract as CPMMContract).collectedFees ?? noFees,
                  }}
                  metric={metric}
                  user={user}
                  shares={Math.abs(position)}
                  sharesOutcome={maxSharesOutcome as 'YES' | 'NO'}
                  setOpen={setShowAdminSellModal}
                  sellForUserId={metric.userId}
                />
              )}
            </>
          )}
        {resolution && resolution !== 'CANCEL' && (
          <TweetButton
            className="h-10"
            tweetText={getWinningTweet(profit, contract, user?.username ?? '')}
          />
        )}
      </Row>
      {mainBinaryMCAnswer && !(contract.creatorBannedFromBetting && areYourBets) && (
        <VersusSellRows contract={contract as CPMMMultiContract} />
      )}
      {includeSellButton &&
        contract.outcomeType === 'NUMBER' &&
        !(contract.creatorBannedFromBetting && includeSellButton.id === contract.creatorId) && (
          <MultiNumericSellPanel contract={contract} userId={metric.userId} />
        )}
    </Col>
  )
}
