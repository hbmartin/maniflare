import { ChevronRightIcon, PencilIcon } from '@heroicons/react/20/solid'
import clsx from 'clsx'
import { useState } from 'react'

import { Answer } from 'common/answer'
import { CPMMMultiContract, getMainBinaryMCAnswer, tradingAllowed } from 'common/contract'
import { formatPercent } from 'common/util/format'
import { getAnswerColor } from 'web/components/charts/contract/answer-colors'
import { useUser } from 'web/hooks/use-user'
import { MOD_ACTION_TEXT_CLASS } from '../moderation/mod-action'
import { onAnswerBetPress } from './answer-components'
import { AnswerComponent, EditAnswerModal, canEditAnswer, isModAnswerEdit } from './answers-panel'

/** The side of a two-answer market an answer is: YES backs the main answer. */
export const versusOutcome = (contract: CPMMMultiContract, answer: Answer): 'YES' | 'NO' =>
  answer.id === getMainBinaryMCAnswer(contract)?.id ? 'YES' : 'NO'

/**
 * A two-answer ("versus") market's answers, as rows: the name on the left,
 * its chance on the right, and its colour as a bar behind. Tapping a row
 * opens the bet dialog on that answer's side, through `onBet`. Without
 * `onBet`, or once betting has stopped, the rows only show the chances.
 * `preloadBet` starts loading that dialog as a Member reaches for a row.
 */
export function BinaryMultiAnswersPanel(props: {
  contract: CPMMMultiContract
  feedReason?: string
  onBet?: (outcome: 'YES' | 'NO') => void
  preloadBet?: () => void
}) {
  const { feedReason, contract, onBet, preloadBet } = props
  const answers = contract.answers
  const user = useUser()
  const isCreatorBanned =
    !!user && user.id === contract.creatorId && contract.creatorBannedFromBetting === true

  if (!tradingAllowed(contract) || !onBet || isCreatorBanned) {
    return (
      <>
        {isCreatorBanned && tradingAllowed(contract) && (
          <div className="rounded-md border border-amber-200 bg-amber-50 p-2 text-center text-sm font-medium text-amber-800 dark:border-amber-800 dark:bg-amber-900/20 dark:text-amber-200">
            Betting disabled
          </div>
        )}
        {answers.map((answer) => (
          <AnswerComponent
            shouldShowLimitOrderChart={false}
            key={answer.id}
            user={null}
            answer={answer}
            contract={contract}
            color={getAnswerColor(answer)}
            feedReason={feedReason}
          />
        ))}
      </>
    )
  }

  return (
    <div className="mx-[2px] mt-1 flex flex-col gap-2">
      {answers.map((answer) => (
        <AnswerRow
          key={answer.id}
          answer={answer}
          contract={contract}
          onBet={() => {
            const outcome = versusOutcome(contract, answer)
            onAnswerBetPress(contract, answer, outcome, user)
            onBet(outcome)
          }}
          preloadBet={preloadBet}
        />
      ))}
    </div>
  )
}

function AnswerRow(props: {
  answer: Answer
  contract: CPMMMultiContract
  onBet: () => void
  preloadBet?: () => void
}) {
  const { answer, contract, onBet, preloadBet } = props
  const user = useUser()
  const [editing, setEditing] = useState(false)
  const canEdit = !!canEditAnswer(answer, contract, user)
  const chance = formatPercent(answer.prob)
  return (
    <div className="flex items-center gap-1">
      <button
        type="button"
        aria-haspopup="dialog"
        aria-label={`Bet on ${answer.text}, ${chance}`}
        className="group relative flex min-h-12 min-w-0 flex-1 items-center overflow-hidden rounded-md text-left"
        onClick={onBet}
        onPointerEnter={preloadBet}
        onFocus={preloadBet}
        onTouchStart={preloadBet}
      >
        <span
          aria-hidden
          className="bg-canvas-50 absolute inset-0 rounded-sm opacity-70 transition-opacity group-hover:opacity-100"
        >
          <span
            className="block h-full rounded-sm dark:brightness-75"
            style={{ width: `max(8px, ${answer.prob * 100}%)`, background: getAnswerColor(answer) }}
          />
        </span>
        <span className="text-ink-1000 relative line-clamp-2 min-w-0 flex-1 px-3 py-2 font-semibold">
          {answer.text}
        </span>
        <span className="text-ink-1000 relative shrink-0 text-lg font-bold tabular-nums">
          {chance}
        </span>
        <ChevronRightIcon aria-hidden className="text-ink-600 relative mx-2 h-5 w-5 shrink-0" />
      </button>
      {canEdit && (
        <button
          type="button"
          className="hover:bg-ink-100 grid h-11 w-11 shrink-0 place-items-center rounded-md"
          aria-label={`Edit answer ${answer.text}`}
          onClick={() => setEditing(true)}
        >
          <PencilIcon
            aria-hidden
            className={clsx(
              'h-4 w-4',
              isModAnswerEdit(answer, contract, user) ? MOD_ACTION_TEXT_CLASS : 'text-primary-700'
            )}
          />
        </button>
      )}
      <EditAnswerModal open={editing} setOpen={setEditing} contract={contract} answer={answer} />
    </div>
  )
}
