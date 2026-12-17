import { useState } from 'react'
import { ChartBarIcon, FireIcon, ShareIcon, Squares2X2Icon } from '@heroicons/react/24/outline'
import { User } from 'common/user'
import clsx from 'clsx'
import { Row } from 'web/components/layout/row'
import { formatMoney } from 'common/util/format'
import { Modal } from 'web/components/layout/modal'
import { Col } from 'web/components/layout/col'
import { InfoTooltip } from '../widgets/info-tooltip'
import { BettingStreakModal } from 'web/components/profile/betting-streak-modal'
import { ProgressBar } from 'web/components/progress-bar'
import { QUEST_DETAILS } from 'common/quest'
import { useQuestStatus } from 'web/hooks/use-quest-status'
import { LoadingIndicator } from 'web/components/widgets/loading-indicator'
import Link from 'next/link'
import { linkClass } from '../widgets/site-link'
import { PollsDontCountNotice } from 'web/components/home/polls-dont-count-notice'

export function QuestsModal(props: {
  open: boolean
  setOpen: (open: boolean) => void
  user: User
  previewFrozen?: boolean
}) {
  const { open, setOpen, user, previewFrozen } = props
  const questStatus = useQuestStatus(user)
  const [showStreakModal, setShowStreakModal] = useState(false)

  const { totalQuestsCompleted, totalQuests, questToCompletionStatus } = questStatus ?? {
    questToCompletionStatus: null,
  }
  if (!questToCompletionStatus)
    return (
      <Modal open={open} setOpen={setOpen} size={'lg'}>
        <LoadingIndicator />
      </Modal>
    )
  const streakStatus = questToCompletionStatus['BETTING_STREAK']
  const shareStatus = questToCompletionStatus['SHARES']
  const createStatus = questToCompletionStatus['MARKETS_CREATED']
  const createThreeStatus = questToCompletionStatus['MARKETS_CREATED_3']

  return (
    <Modal open={open} setOpen={setOpen} size={'lg'}>
      <div className="bg-canvas-0 text-ink-1000 rounded-lg p-3">
        <Col className={'mb-6 items-center justify-center gap-2'}>
          <h2 className="text-ink-1000 text-xl font-bold">Your quests</h2>
          <span className="text-ink-700 text-sm tabular-nums">
            {totalQuestsCompleted} of {totalQuests} complete
          </span>
          <ProgressBar
            value={totalQuestsCompleted / totalQuests}
            max={1}
            className={'mb-1 w-1/2'}
          />
        </Col>
        <Col className={'mb-4 gap-6'}>
          <h3 className="text-ink-700 font-semibold">Daily</h3>
          <QuestRow
            icon={FireIcon}
            title={
              (user.currentBettingStreak ?? 0) > 0
                ? `Continue your ${user.currentBettingStreak}-day betting streak`
                : 'Bet once a day'
            }
            complete={streakStatus.currentCount >= streakStatus.requiredCount}
            status={`${streakStatus.currentCount} of ${streakStatus.requiredCount}`}
            onClick={() => setShowStreakModal(true)}
          />
          <QuestRow
            icon={ShareIcon}
            title={`Share ${shareStatus.requiredCount} market today`}
            complete={shareStatus.currentCount >= shareStatus.requiredCount}
            status={`${shareStatus.currentCount} of ${shareStatus.requiredCount}`}
            reward={QUEST_DETAILS.SHARES.rewardAmount}
            info={'Share a market with a friend.'}
          />
          <Col className="gap-2">
            <h3 className="text-ink-700 font-semibold">Weekly</h3>
            <PollsDontCountNotice />
          </Col>
          <QuestRow
            icon={ChartBarIcon}
            title={`Create a market this week`}
            complete={createStatus.currentCount >= createStatus.requiredCount}
            status={`${createStatus.currentCount} of ${createStatus.requiredCount}`}
            reward={QUEST_DETAILS.MARKETS_CREATED.rewardAmount}
            href={'/create'}
          />
          <QuestRow
            icon={Squares2X2Icon}
            title={`Create ${createThreeStatus.requiredCount} markets this week`}
            complete={createThreeStatus.currentCount >= createThreeStatus.requiredCount}
            status={`${createThreeStatus.currentCount} of ${createThreeStatus.requiredCount}`}
            reward={QUEST_DETAILS.MARKETS_CREATED_3.rewardAmount}
            href={'/create'}
          />
        </Col>
      </div>
      <BettingStreakModal
        isOpen={showStreakModal}
        setOpen={setShowStreakModal}
        currentUser={user}
        previewFrozen={previewFrozen}
      />
    </Modal>
  )
}

const QuestRow = (props: {
  icon: typeof FireIcon
  title: string
  complete: boolean
  status: string
  reward?: number
  info?: string
  href?: string
  onClick?: () => void
}) => {
  const { title, complete, status, reward, icon: Icon, info, href, onClick } = props
  return (
    <Row className={'justify-between'}>
      <Col>
        <Row className={'gap-4 sm:gap-6'}>
          <Icon
            aria-hidden
            className={clsx(
              'mt-1 h-8 w-8 shrink-0',
              complete ? 'text-primary-700' : 'text-ink-400'
            )}
          />
          <Col>
            <span className={clsx('text-left sm:text-lg')}>
              {href ? (
                <Link className={clsx(linkClass, 'inline-flex min-h-11 items-center')} href={href}>
                  {title}
                </Link>
              ) : onClick ? (
                <button type="button" className="min-h-11 text-left" onClick={onClick}>
                  {title}
                </button>
              ) : (
                title
              )}
              {info && <InfoTooltip className={'mb-1! ml-1 h-4! w-4!'} text={info} />}
            </span>
            <span
              className={clsx(
                'text-sm tabular-nums',
                complete ? 'text-primary-700 font-semibold' : 'text-ink-600'
              )}
            >
              {complete ? 'Complete' : status}
            </span>
          </Col>
        </Row>
      </Col>
      {reward !== undefined && (
        <Col className={''}>
          <span
            className={clsx(
              'text-lg tabular-nums',
              complete ? 'text-ink-1000 font-semibold' : 'text-ink-600'
            )}
          >
            +{formatMoney(reward)}
          </span>
        </Col>
      )}
    </Row>
  )
}
