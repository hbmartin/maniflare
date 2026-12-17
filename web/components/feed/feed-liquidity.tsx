import dayjs from 'dayjs'
import { useUser } from 'web/hooks/use-user'
import { Row } from 'web/components/layout/row'
import { Avatar, type AvatarSizeType, EmptyAvatar } from 'web/components/widgets/avatar'
import { RelativeTimestamp } from 'web/components/relative-timestamp'
import { LiquidityProvision } from 'common/liquidity-provision'
import { UserLink } from 'web/components/widgets/user-link'
import { UserHovercard } from '../user/user-hovercard'
import { useDisplayUserById } from 'web/hooks/use-users'
import { DisplayUser } from 'common/api/user-types'
import { MoneyDisplay } from '../bet/money-display'
import clsx from 'clsx'

export function FeedLiquidity(props: {
  liquidity: LiquidityProvision
  avatarSize?: AvatarSizeType
  className?: string
}) {
  const { liquidity, avatarSize, className } = props
  const { userId, createdTime } = liquidity

  const showUser = dayjs(createdTime).isAfter('2022-06-01')

  const bettor = useDisplayUserById(userId) ?? undefined

  const user = useUser()
  const isSelf = user?.id === userId

  // A row of amount 0 only moves LP shares: nobody added or got back mana.
  if (liquidity.amount === 0) return null

  return (
    <Row className={clsx('items-stretch gap-2', className)}>
      {isSelf ? (
        <Avatar
          avatarUrl={user.avatarUrl}
          username={user.username}
          name={user.name}
          userId={user.id}
          size={avatarSize}
        />
      ) : showUser && bettor ? (
        <UserHovercard userId={userId}>
          <Avatar
            avatarUrl={bettor.avatarUrl}
            username={bettor.username}
            name={bettor.name}
            userId={bettor.id}
            size={avatarSize}
          />
        </UserHovercard>
      ) : (
        <div className="relative px-1">
          <EmptyAvatar />
        </div>
      )}
      <LiquidityStatusText liquidity={liquidity} isSelf={isSelf} bettor={bettor} />
    </Row>
  )
}

function LiquidityStatusText(props: {
  liquidity: LiquidityProvision
  isSelf: boolean
  bettor?: DisplayUser
}) {
  const { liquidity, bettor, isSelf } = props
  const { amount, createdTime, isAnte, withdrawnBy } = liquidity

  return (
    <div className="text-ink-1000 flex flex-wrap items-center gap-x-1 pr-4 text-sm">
      {bettor ? (
        <UserHovercard userId={bettor.id}>
          <UserLink user={bettor} className="font-semibold" />
        </UserHovercard>
      ) : (
        <span>{isSelf ? 'You' : 'A Member'}</span>
      )}
      <span>
        {isAnte
          ? 'created the market with'
          : amount >= 0
            ? 'added'
            : withdrawnBy
              ? // Their share of someone else's withdrawal
                'got back'
              : 'withdrew'}
      </span>
      <MoneyDisplay amount={Math.abs(amount)} />
      <span>liquidity</span>
      <RelativeTimestamp time={createdTime} />
    </div>
  )
}
