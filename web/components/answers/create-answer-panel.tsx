import { ChevronDownIcon, MagnifyingGlassIcon, XCircleIcon } from '@heroicons/react/20/solid'
import clsx from 'clsx'
import { MultiSort } from 'common/answer'
import { MultiContract, SORTS } from 'common/contract'
import { getAnswerCostFromLiquidity } from 'common/tier'
import { InfoTip } from 'web/components/widgets/info-tip'
import { useLayoutEffect, useRef, useState } from 'react'
import toast from 'react-hot-toast'
import { api } from 'web/lib/api/api'
import { withTracking } from 'web/lib/service/analytics'
import { Button } from '../buttons/button'
import DropdownMenu from '../widgets/dropdown-menu'
import { Col } from '../layout/col'
import { Row } from '../layout/row'
import generateFilterDropdownItems from '../search/search-dropdown-helpers'
import { InfoTooltip } from '../widgets/info-tooltip'
import { Input } from '../widgets/input'
import { MoneyDisplay } from '../bet/money-display'
import { MOD_ACTION_TEXT_CLASS, ModActionBadge } from '../moderation/mod-action'

function MultiSortDropdown(props: { sort: MultiSort; setSort: (sort: MultiSort) => void }) {
  const { sort, setSort } = props
  return (
    <DropdownMenu
      closeOnClick
      items={generateFilterDropdownItems(SORTS, setSort)}
      buttonContent={
        <Row className="text-ink-500 items-center gap-0.5">
          <span className="whitespace-nowrap text-sm font-medium">
            {sort === 'old' ? 'Original order' : SORTS.find((s) => s.value === sort)?.label}
          </span>
          <ChevronDownIcon className="h-4 w-4" />
        </Row>
      }
      buttonClass={
        'h-8 rounded-full bg-ink-100 hover:bg-ink-200 text-ink-600 dark:bg-ink-300 dark:hover:bg-ink-400 py-1 text-sm px-3'
      }
    />
  )
}

export function SearchCreateAnswerPanel(props: {
  contract: MultiContract
  canAddAnswer: boolean
  text: string
  setText: (text: string) => void
  setIsSearchOpen?: (isSearchOpen: boolean) => void
  className?: string
  sort: MultiSort
  setSort: (sort: MultiSort) => void
  showDefaultSort?: boolean
  setDefaultSort: () => void
  // Can only set the default sort because the user is a mod or admin
  defaultSortModAction?: boolean
}) {
  const {
    contract,
    text,
    setText,
    setIsSearchOpen,
    className,
    sort,
    setSort,
    showDefaultSort,
    setDefaultSort,
    defaultSortModAction,
  } = props

  const canAddAnswer = props.canAddAnswer

  const [isSubmitting, setIsSubmitting] = useState(false)
  const [isAddingAnswer, setIsAddingAnswer] = useState(false)
  const [isInputFocused, setIsInputFocused] = useState(false)
  const shouldExpandSearch = isInputFocused || text.length > 0
  const showSearch = canAddAnswer || text || contract.answers.length > 7
  const isChoice = contract.outcomeType === 'MULTIPLE_CHOICE'

  const canSubmit = text && !isSubmitting

  const submitAnswer = async () => {
    if (canSubmit) {
      setIsSubmitting(true)

      try {
        await api('market/:contractId/answer', {
          contractId: contract.id,
          text,
        })
        setText('')
      } catch (e: any) {
        toast.error(e?.message || 'Error adding answer')
      }

      setIsSubmitting(false)
      setSort('new')
    }
  }

  const handleAddAnswerClick = () => {
    if (!text) {
      setIsAddingAnswer(true)
      inputRef.current?.focus()
    } else {
      submitAnswer()
    }
  }

  const inputRef = useRef<HTMLInputElement>(null)
  const buttonsRef = useRef<HTMLDivElement>(null)

  useLayoutEffect(() => {
    if (inputRef.current && buttonsRef.current) {
      const buttonsWidth = buttonsRef.current.offsetWidth
      inputRef.current.style.paddingRight = `${buttonsWidth + 8}px`
    }
  }, [text, canAddAnswer])

  return (
    <Col className={clsx(className)}>
      <Row className="w-full flex-wrap items-center gap-1 py-1 sm:gap-2">
        {isChoice && (
          <Row className={clsx('items-center gap-1', showSearch ? 'w-full' : 'flex-1')}>
            <h2 className="text-ink-700 text-sm font-semibold">
              {contract.shouldAnswersSumToOne
                ? 'One answer wins'
                : 'Each answer resolves separately'}
            </h2>
            <InfoTip title="Multiple-choice markets">
              {contract.shouldAnswersSumToOne
                ? 'The chances add up to 100%, apart from rounding. Bet Yes if you expect that answer to win. Bet No if you expect another answer to win.'
                : 'Each answer has its own Yes or No outcome. Several can win at once, so the chances need not add up to 100%.'}
            </InfoTip>
          </Row>
        )}
        {showSearch && (
          <div className="relative min-w-0 flex-1">
            <Input
              value={text}
              ref={inputRef}
              onFocus={() => {
                setIsInputFocused(true)
                setIsSearchOpen?.(true)
              }}
              onChange={(e) => {
                setText(e.target.value)
                if (isAddingAnswer) {
                  setIsAddingAnswer(false)
                }
              }}
              className="bg-canvas-50! h-8! w-full grow rounded-full! pl-7! text-sm"
              placeholder={
                isAddingAnswer
                  ? 'Enter new answer'
                  : canAddAnswer
                    ? 'Search or add answer'
                    : 'Search answers'
              }
              onBlur={() => {
                setIsInputFocused(false)
                if (!text) {
                  setIsSearchOpen?.(false)
                  setIsAddingAnswer(false)
                }
              }}
            />
            <MagnifyingGlassIcon
              className="text-ink-500 absolute left-2 top-2 h-4 w-4"
              aria-hidden
            />
            {(text || canAddAnswer) && (
              <Row ref={buttonsRef} className="absolute right-1 top-0.5 h-7 items-center gap-1.5">
                {text && (
                  <button
                    className={clsx('group h-full')}
                    onMouseDown={(e) => e.preventDefault()}
                    onTouchStart={(e) => e.preventDefault()}
                    onClick={() => setText('')}
                  >
                    <XCircleIcon className="fill-ink-500 dark:fill-ink-500 group-hover:fill-ink-600 dark:group-hover:fill-ink-600 h-7 w-7 items-center transition-colors" />
                  </button>
                )}

                {canAddAnswer && (
                  <Button
                    className="rounded-full! px-3!"
                    size="2xs"
                    color={text ? 'indigo' : 'gray-outline'}
                    loading={isSubmitting}
                    onClick={withTracking(handleAddAnswerClick, 'submit answer')}
                  >
                    <span className="">Add</span>
                    {text ? (
                      <span className="text-ink-200 dark:text-ink-800 ml-1">
                        <MoneyDisplay
                          amount={getAnswerCostFromLiquidity(
                            contract.totalLiquidity,
                            contract.answers.length
                          )}
                        />
                      </span>
                    ) : (
                      <span className="ml-1">answer</span>
                    )}
                  </Button>
                )}
              </Row>
            )}
          </div>
        )}
        <div className={clsx('shrink-0', shouldExpandSearch ? 'hidden sm:block' : 'block')}>
          <MultiSortDropdown sort={sort} setSort={setSort} />
        </div>
      </Row>
      {showDefaultSort && (
        <Row
          className={clsx(
            'grow items-center justify-end gap-0.5 text-sm font-semibold',
            defaultSortModAction ? MOD_ACTION_TEXT_CLASS : 'text-primary-700'
          )}
        >
          {defaultSortModAction && <ModActionBadge />}
          <button className="hover:underline" onClick={setDefaultSort}>
            Set default
          </button>
          <div className="mb-1 flex items-center">
            <InfoTooltip
              size="sm"
              text={`This sets the default sort order to ${
                SORTS.find((s) => s.value === sort)?.label
              } for everyone`}
              tooltipParams={{ placement: 'bottom' }}
            />
          </div>
        </Row>
      )}
    </Col>
  )
}
