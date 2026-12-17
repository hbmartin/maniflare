import dayjs from 'dayjs'
import { Col } from 'web/components/layout/col'
import { formatMoney, formatMoneyChange, formatWithToken } from 'common/util/format'
import { Row } from 'web/components/layout/row'
import clsx from 'clsx'
import { User } from 'common/user'
import { sumBy } from 'lodash'
import { ReactNode, useEffect, useState } from 'react'
import {
  AnyBalanceChangeType,
  BALANCE_CHANGE_TYPE_LABELS,
  BetBalanceChange,
  isBetChange,
  isTxnChange,
  TxnBalanceChange,
} from 'common/balance-change'
import Link from 'next/link'
import {
  ArrowsRightLeftIcon,
  ArrowTrendingDownIcon,
  ArrowTrendingUpIcon,
  BackwardIcon,
  BanknotesIcon,
  BuildingLibraryIcon,
  CheckCircleIcon,
  GiftIcon,
  HeartIcon,
} from '@heroicons/react/20/solid'
import { DropletIcon } from 'web/components/icons/droplet-icon'
import { contractPathWithoutContract } from 'common/contract'
import { linkClass } from 'web/components/widgets/site-link'
import { ScaleIcon } from '@heroicons/react/24/outline'
import { CalendarIcon } from '@heroicons/react/20/solid'
import { Input } from 'web/components/widgets/input'
import { assertUnreachable } from 'common/util/types'
import { useAPIGetter } from 'web/hooks/use-api-getter'
import { Button } from 'web/components/buttons/button'
import { QuestType } from 'common/quest'
import { PaginationNextPrev } from '../widgets/pagination'
import { SelectDropdown } from '../widgets/select-dropdown'
import { DateTime } from '../widgets/date-time'

const BALANCE_CHANGES_PER_PAGE = 50

const CHANGE_TYPE_OPTIONS = [
  { value: 'all', label: 'All types' },
  ...Object.entries(BALANCE_CHANGE_TYPE_LABELS).map(([value, label]) => ({
    value,
    label,
  })),
]

export const BalanceChangeTable = (props: { user: User }) => {
  const { user } = props

  const [page, setPage] = useState(0)
  const [before, setBefore] = useState<number | undefined>(undefined)
  const [after, setAfter] = useState<number | undefined>(undefined)
  const [showDateFilters, setShowDateFilters] = useState(false)
  const [changeType, setChangeType] = useState<string>('all')

  const [query, setQuery] = useState('')

  // When a text query is active, fetch all results (no pagination) so the
  // client-side filter sees everything, not just the current page.
  const isSearching = query.trim().length > 0
  const pageOffset = isSearching ? 0 : page * BALANCE_CHANGES_PER_PAGE
  const pageLimit = isSearching ? 1000 : BALANCE_CHANGES_PER_PAGE + 1
  const changeTypeParam = changeType === 'all' ? undefined : changeType

  const { data: allBalanceChanges, loading } = useAPIGetter(
    'get-balance-changes',
    {
      userId: user.id,
      before,
      after,
      limit: pageLimit,
      offset: pageOffset,
      changeType: changeTypeParam,
    },
    undefined,
    `balance-changes-${user.id}-${pageOffset}-${pageLimit}-${
      before ?? 'none'
    }-${after ?? 'none'}-${changeType}`
  )
  const { data: previousBalanceChangesData } = useAPIGetter(
    'get-balance-changes',
    page === 0 || isSearching
      ? undefined
      : {
          userId: user.id,
          before,
          after,
          limit: pageOffset,
          changeType: changeTypeParam,
        },
    undefined,
    `balance-changes-${user.id}-previous-${pageOffset}-${before ?? 'none'}-${
      after ?? 'none'
    }-${changeType}`,
    page > 0 && !isSearching
  )

  useEffect(() => {
    setPage(0)
  }, [query, before, after, changeType])
  const previousBalanceChanges = previousBalanceChangesData ?? []
  const currentPageBalanceChanges = isSearching
    ? (allBalanceChanges ?? [])
    : (allBalanceChanges ?? []).slice(0, BALANCE_CHANGES_PER_PAGE)
  const hasNextPage = !isSearching && (allBalanceChanges?.length ?? 0) > BALANCE_CHANGES_PER_PAGE
  const balanceChanges = currentPageBalanceChanges.filter((change) => {
    const { type } = change
    const contractQuestion = ('contract' in change && change.contract?.question) || ''
    const changeType = type
    const userUsername = 'user' in change ? (change.user?.username ?? '') : ''
    const answerText = 'answer' in change ? (change.answer?.text ?? '') : ''
    const betText = 'bet' in change ? betChangeToText(change) : ''
    return (
      contractQuestion.toLowerCase().includes(query.toLowerCase()) ||
      changeType.toLowerCase().includes(query.toLowerCase()) ||
      (txnTypeToDescription(changeType) || '').toLowerCase().includes(query.toLowerCase()) ||
      answerText.toLowerCase().includes(query.toLowerCase()) ||
      ((isTxnChange(change) && txnTitle(change)) || '')
        .toLowerCase()
        .includes(query.toLowerCase()) ||
      userUsername.toLowerCase().includes(query.toLowerCase()) ||
      betText.toLowerCase().includes(query.toLowerCase())
    )
  })

  return (
    <Col className={'w-full justify-center gap-4 py-1'}>
      <Input
        type={'text'}
        className="w-full"
        placeholder={'Search your balance changes'}
        value={query}
        onChange={(e) => setQuery(e.target.value)}
      />

      <Row className="flex-wrap items-center justify-between gap-2">
        <Row className="flex-wrap items-center gap-2">
          {showDateFilters ? (
            <Row className="flex-wrap items-center gap-2">
              <Row className="flex-nowrap items-center gap-2">
                <Input
                  type="date"
                  className="dark:date-range-input-white text-ink-700 h-8! w-[120px] px-2! py-1! text-sm"
                  value={after ? dayjs(after).format('YYYY-MM-DD') : ''}
                  max={before ? dayjs(before).format('YYYY-MM-DD') : undefined}
                  onChange={(e) =>
                    setAfter(
                      e.target.value ? dayjs(e.target.value).startOf('day').valueOf() : undefined
                    )
                  }
                />
                <span className="text-ink-700 whitespace-nowrap text-sm">to</span>
                <Input
                  type="date"
                  className="dark:date-range-input-white text-ink-700 h-8! w-[120px] px-2! py-1! text-sm"
                  value={before ? dayjs(before).format('YYYY-MM-DD') : ''}
                  min={after ? dayjs(after).format('YYYY-MM-DD') : undefined}
                  onChange={(e) =>
                    setBefore(
                      e.target.value ? dayjs(e.target.value).endOf('day').valueOf() : undefined
                    )
                  }
                />
              </Row>
              <Row className="flex-nowrap items-center gap-2">
                <Button
                  color="gray-outline"
                  className="whitespace-nowrap"
                  size="xs"
                  onClick={() => {
                    setAfter(undefined)
                    setBefore(undefined)
                  }}
                >
                  Clear dates
                </Button>
                <Button
                  color="gray-outline"
                  className="whitespace-nowrap"
                  size="xs"
                  onClick={() => setShowDateFilters(false)}
                >
                  Hide dates
                </Button>
              </Row>
            </Row>
          ) : (
            <Row className="items-center gap-2">
              <span className="text-ink-700 text-sm">
                <DateRangeText after={after} before={before} />
              </span>
              <Button
                color="gray-outline"
                size="xs"
                className="whitespace-nowrap"
                onClick={() => setShowDateFilters(true)}
              >
                <CalendarIcon className="mr-1 h-4 w-4" />
                Filter dates
              </Button>
            </Row>
          )}
          <SelectDropdown
            value={changeType}
            options={CHANGE_TYPE_OPTIONS}
            onChange={setChangeType}
            buttonClassName="h-8! py-1! text-sm! whitespace-nowrap"
            aria-label="Filter by change type"
          />
        </Row>
      </Row>

      <span className="text-ink-700 text-sm" role="status">
        {balanceChanges.length > 0
          ? (isSearching
              ? `Showing ${balanceChanges.length} result${balanceChanges.length === 1 ? '' : 's'}`
              : `Showing ${page * BALANCE_CHANGES_PER_PAGE + 1}–${
                  page * BALANCE_CHANGES_PER_PAGE + balanceChanges.length
                }`) +
            // The totals line: what the changes shown add up to.
            ` · Net change ${formatMoneyChange(sumBy(balanceChanges, 'amount'))}`
          : loading
            ? 'Loading balance changes…'
            : 'No balance changes found'}
      </span>

      <RenderBalanceChanges
        avatarSize={'md'}
        balanceChanges={balanceChanges}
        previousBalanceChanges={previousBalanceChanges}
        user={user}
        hideBalance={!!query || changeType !== 'all'}
      />
      <PaginationNextPrev
        isStart={page === 0}
        isEnd={!hasNextPage}
        isLoading={loading}
        isComplete={!hasNextPage}
        getPrev={() => setPage(page - 1)}
        getNext={() => setPage(page + 1)}
      />
    </Col>
  )
}

function RenderBalanceChanges(props: {
  balanceChanges: AnyBalanceChangeType[]
  previousBalanceChanges?: AnyBalanceChangeType[]
  user: User
  avatarSize: 'sm' | 'md'
  hideBalance?: boolean
}) {
  const { balanceChanges, previousBalanceChanges = [], user, avatarSize, hideBalance } = props
  let currBalance = user.balance
  for (const change of previousBalanceChanges) currBalance -= change.amount
  const balanceRunningTotals = [
    currBalance,
    ...balanceChanges.map((change) => {
      currBalance -= change.amount
      return currBalance
    }),
  ]

  return (
    <>
      {balanceChanges.map((change, i) => {
        if (isBetChange(change)) {
          return (
            <BetBalanceChangeRow
              key={change.key}
              change={change}
              balance={balanceRunningTotals[i]}
              avatarSize={avatarSize}
              hideBalance={hideBalance}
            />
          )
        } else if (isTxnChange(change)) {
          return (
            <TxnBalanceChangeRow
              key={change.key}
              change={change as TxnBalanceChange}
              balance={balanceRunningTotals[i]}
              avatarSize={avatarSize}
              hideBalance={hideBalance}
            />
          )
        } else {
          assertUnreachable(change)
        }
      })}
    </>
  )
}

function ChangeIcon(props: {
  slug: string | undefined
  symbol: string | ReactNode
  className: string
  avatarSize: 'sm' | 'md'
}) {
  const { symbol, slug, avatarSize, className } = props
  const image = (
    <>
      <div
        className={clsx(
          avatarSize === 'sm' ? 'h-8 w-8' : 'h-10 w-10',
          'flex items-center justify-center rounded-full',
          className
        )}
      >
        {symbol}
      </div>
    </>
  )

  return (
    <div className="relative">
      {slug ? (
        <Link href={slug} onClick={(e) => e.stopPropagation()}>
          {image}
        </Link>
      ) : (
        image
      )}
    </div>
  )
}

const BetBalanceChangeRow = (props: {
  change: BetBalanceChange
  balance: number
  avatarSize: 'sm' | 'md'
  hideBalance?: boolean
}) => {
  const { change, balance, avatarSize, hideBalance } = props
  const { amount, contract, answer, bet, type } = change
  const { outcome } = bet
  const { slug, question, creatorUsername } = contract
  const niceAmount = formatWithToken({
    amount: Math.abs(amount),
    token: 'M$',
    short: true,
  })
  const direction =
    type === 'redeem_shares'
      ? 'sideways'
      : type === 'sell_shares' && outcome === 'YES'
        ? 'down'
        : type === 'sell_shares' && outcome === 'NO'
          ? 'up'
          : outcome === 'YES'
            ? 'up'
            : 'down'
  return (
    <Row className={'gap-2'}>
      <Col className={'mt-0.5'}>
        <ChangeIcon
          avatarSize={avatarSize}
          slug={slug ? contractPathWithoutContract(creatorUsername, slug) : undefined}
          symbol={
            type === 'loan_payment' ? (
              <BuildingLibraryIcon className="h-5 w-5" aria-hidden />
            ) : (
              <div>
                {direction === 'up' ? (
                  <ArrowTrendingUpIcon className={'h-5 w-5 '} />
                ) : direction === 'down' ? (
                  <ArrowTrendingDownIcon className={'h-5 w-5'} />
                ) : (
                  <ArrowsRightLeftIcon className={'h-4 w-4'} />
                )}
              </div>
            )
          }
          className={clsx(
            'bg-ink-100',
            direction === 'up'
              ? 'text-teal-700'
              : direction === 'down'
                ? 'text-red-700 dark:text-red-400'
                : 'text-ink-700'
          )}
        />
      </Col>
      <Col className={'w-full overflow-x-hidden'}>
        <Row className={'justify-between gap-2'}>
          {slug ? (
            <Link
              href={contractPathWithoutContract(creatorUsername, slug)}
              className={clsx('line-clamp-2', linkClass)}
            >
              {question}
            </Link>
          ) : (
            <div className={clsx('line-clamp-2')}>{question}</div>
          )}
          <span
            className={clsx(
              'inline-flex whitespace-nowrap tabular-nums',
              amount > 0 ? 'text-teal-700' : 'text-ink-600'
            )}
          >
            {amount > 0 ? '+' : '-'}
            {niceAmount}
          </span>
        </Row>
        <Row>
          <div className={clsx('text-ink-600 line-clamp-1')}>
            {betChangeToText(change)} {answer ? ` on ${answer.text}` : ''}
          </div>
        </Row>
        <Row className={'text-ink-600'}>
          {!hideBalance && (
            <>
              {formatMoney(balance)}
              {'·'}
            </>
          )}{' '}
          <DateTime time={change.createdTime} format="date-time" />
        </Row>
      </Col>
    </Row>
  )
}

const TxnBalanceChangeRow = (props: {
  change: TxnBalanceChange
  balance: number
  avatarSize: 'sm' | 'md'
  hideBalance?: boolean
}) => {
  const { change, balance, avatarSize, hideBalance } = props
  const { contract, amount, type, user, description } = change

  return (
    <Row className={'gap-2'}>
      <Col className={'mt-0.5'}>
        <ChangeIcon
          avatarSize={avatarSize}
          slug={
            contract?.slug
              ? contractPathWithoutContract(contract.creatorUsername, contract.slug)
              : user?.username
          }
          symbol={
            type === 'MANA_PAYMENT' ? (
              <BanknotesIcon className="h-5 w-5" aria-hidden />
            ) : type === 'ADD_SUBSIDY' ? (
              <DropletIcon className="h-5 w-5" level="full" aria-hidden />
            ) : type === 'CONTRACT_RESOLUTION_PAYOUT' ? (
              <CheckCircleIcon className="h-5 w-5" aria-hidden />
            ) : type === 'CONTRACT_UNDO_RESOLUTION_PAYOUT' ? (
              <BackwardIcon className="h-5 w-5" aria-hidden />
            ) : type === 'CREATE_CONTRACT_ANTE' || type === 'BOUNTY_POSTED' ? (
              <ScaleIcon className="h-5 w-5" aria-hidden />
            ) : type === 'ADMIN_REWARD' ? (
              <HeartIcon className="h-5 w-5" aria-hidden />
            ) : type === 'LOAN' || type === 'MARGIN_LOAN' ? (
              <BuildingLibraryIcon className="h-5 w-5" aria-hidden />
            ) : [
                'UNIQUE_BETTOR_BONUS',
                'SIGNUP_BONUS',
                'QUEST_REWARD',
                'LEAGUE_PRIZE',
                'BOUNTY_AWARDED',
              ].includes(type) ? (
              <GiftIcon className="h-5 w-5" aria-hidden />
            ) : (
              ''
            )
          }
          className="bg-ink-100 text-ink-700"
        />
      </Col>
      <Col className={'w-full'}>
        <Row className={'justify-between'}>
          {contract && contract.slug ? (
            <Link
              href={contractPathWithoutContract(contract.creatorUsername, contract.slug)}
              className={clsx('line-clamp-2', linkClass)}
            >
              {txnTitle(change)}
            </Link>
          ) : user ? (
            <Link href={'/' + user.username} className={clsx('line-clamp-2', linkClass)}>
              {txnTitle(change)}
            </Link>
          ) : (
            <div className={clsx('line-clamp-2')}>{txnTitle(change)}</div>
          )}

          <span
            className={clsx('shrink-0 tabular-nums', amount > 0 ? 'text-teal-700' : 'text-ink-600')}
          >
            {amount > 0 ? '+' : '-'}
            {formatMoney(amount).replace('-', '')}
          </span>
        </Row>
        <div className={'text-ink-600'}>{txnTypeToDescription(type) ?? description ?? type}</div>
        <Row className={'text-ink-600'}>
          {!hideBalance && (
            <>
              {formatMoney(balance)}
              {' · '}
            </>
          )}
          <DateTime time={change.createdTime} format="date-time" />
        </Row>
      </Col>
    </Row>
  )
}

function DateRangeText(props: { after?: number; before?: number }) {
  const { after, before } = props
  if (!after && !before) return <>Any date</>
  return (
    <>
      {after ? <DateTime time={after} format="date" /> : 'Any date'} –{' '}
      {before ? <DateTime time={before} format="date" /> : 'Today'}
    </>
  )
}

const betChangeToText = (change: BetBalanceChange) => {
  const { type, bet } = change
  const { outcome } = bet
  return type === 'redeem_shares'
    ? `Redeem shares`
    : type === 'loan_payment'
      ? `Pay back loan`
      : type === 'fill_bet'
        ? `Fill ${outcome} limit order`
        : type === 'sell_shares'
          ? `Sell ${outcome} shares`
          : `Buy ${outcome}`
}

const txnTitle = (change: TxnBalanceChange) => {
  const { type, contract, user, questType, answerText } = change

  if (user) {
    return user.username
  }
  if (answerText) {
    return answerText
  }
  if (contract) {
    return contract.question
  }

  switch (type) {
    case 'QUEST_REWARD':
      return questType ? questTypeToDescription(questType) : ''
    case 'ADMIN_REWARD':
      return change.description ?? 'Granted by an Admin'
    case 'LOAN':
      return 'Loan'
    case 'MARGIN_LOAN':
      return 'Margin loan'
    case 'LEAGUE_PRIZE':
      return 'League prize'
    case 'SIGNUP_BONUS':
      return change.description ?? 'Starting mana'
    default:
      return type
  }
}

const txnTypeToDescription = (txnCategory: string) => {
  switch (txnCategory) {
    case 'CANCEL_UNIQUE_BETTOR_BONUS':
      return 'Cancel unique trader bonus'
    case 'CONTRACT_RESOLUTION_PAYOUT':
      return 'Payout'
    case 'CREATE_CONTRACT_ANTE':
      return 'Liquidity'
    case 'UNIQUE_BETTOR_BONUS':
      return 'Trader bonus'
    case 'SIGNUP_BONUS':
      return 'Starting mana'
    case 'ADMIN_REWARD':
      return 'Admin grants'
    case 'QUEST_REWARD':
      return 'Quests'
    case 'CONTRACT_UNDO_RESOLUTION_PAYOUT':
      return 'Unresolve'
    case 'ADD_SUBSIDY':
      return 'Added liquidity'
    case 'BOUNTY_POSTED':
      return 'Bounty posted'
    case 'BOUNTY_AWARDED':
      return 'Bounty awarded'
    case 'MANA_PAYMENT':
      return 'Transfer'
    case 'LOAN':
      return ''
    case 'MARGIN_LOAN':
      return ''
    default:
      return null
  }
}

const questTypeToDescription = (questType: QuestType) => {
  switch (questType) {
    case 'SHARES':
      return 'Sharing bonus'
    case 'MARKETS_CREATED':
      return 'Creation bonus'
    case 'MARKETS_CREATED_3':
      return '3-market creation bonus'
    default:
      return 'questType'
  }
}
