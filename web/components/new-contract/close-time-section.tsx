import { CreateableOutcomeType } from 'common/contract'
import dayjs from 'dayjs'
import { Col } from 'web/components/layout/col'
import { Row } from 'web/components/layout/row'
import { ChoicesToggleGroup } from 'web/components/widgets/choices-toggle-group'
import clsx from 'clsx'
import { Input } from 'web/components/widgets/input'
import { getLocalTimezoneShort } from 'client-common/lib/time'

export const CloseTimeSection = (props: {
  closeDate: string | undefined
  setCloseDate: (closeDate: string | undefined) => void
  closeHoursMinutes: string | undefined
  setCloseHoursMinutes: (closeHoursMinutes: string | undefined) => void
  outcomeType: CreateableOutcomeType
  submitState: 'EDITING' | 'LOADING' | 'DONE'
  setNeverCloses: (neverCloses: boolean) => void
  neverCloses: boolean
  inheritedCloseTimePending?: boolean
  initTime: string
}) => {
  const closeDateMap: { [key: string]: number | string } = {
    'A day': 1,
    'A week': 7,
    '30 days': 30,
    'This year': dayjs().endOf('year').diff(dayjs(), 'day'),
  }

  const {
    closeDate,
    initTime,
    setCloseDate,
    closeHoursMinutes,
    setCloseHoursMinutes,
    outcomeType,
    submitState,
    setNeverCloses,
    neverCloses,
  } = props

  function setCloseDateInDays(days: number) {
    const newCloseDate = dayjs().add(days, 'day').format('YYYY-MM-DD')
    setCloseDate(newCloseDate)
  }

  const timezone = getLocalTimezoneShort()
  const NEVER = 'Never'
  if (outcomeType == 'POLL') {
    closeDateMap['Never'] = NEVER
  }
  if (outcomeType == 'STONK') {
    return null
  }
  return (
    <Col className="items-start">
      {props.inheritedCloseTimePending && (
        <p className="text-ink-500 mb-2 text-sm" role="status">
          Loading the linked market's deadline. You can choose your own date instead.
        </p>
      )}
      <Row className={'w-full items-center gap-2'}>
        <ChoicesToggleGroup
          currentChoice={
            props.inheritedCloseTimePending
              ? undefined
              : !closeDate
                ? NEVER
                : dayjs(`${closeDate}T23:59`).diff(dayjs(), 'day')
          }
          setChoice={(choice) => {
            if (choice == NEVER) {
              setNeverCloses(true)
              setCloseDate(undefined)
            } else {
              setNeverCloses(false)
              setCloseDateInDays(choice as number)
            }

            if (!closeHoursMinutes) {
              setCloseHoursMinutes(initTime)
            }
          }}
          ariaLabel="Close date presets"
          choicesMap={closeDateMap}
          disabled={submitState === 'LOADING'}
          className={clsx('flex-wrap !gap-1', outcomeType == 'POLL' ? 'text-xs sm:text-sm' : '')}
        />
      </Row>
      {!neverCloses && (
        <Col className="mt-4 w-full gap-2">
          <Row className="flex-wrap items-center gap-3">
            <label htmlFor="close-date" className="text-ink-900 flex-1 font-medium">
              Date
              <Input
                id="close-date"
                step={1}
                type="date"
                className="dark:date-range-input-white mt-1 w-full min-w-36 !text-base"
                onClick={(e) => e.stopPropagation()}
                onChange={(e) => {
                  setCloseDate(e.target.value)
                  if (!closeHoursMinutes) {
                    setCloseHoursMinutes(initTime)
                  }
                }}
                min={dayjs().format('YYYY-MM-DD')}
                max="9999-12-31"
                disabled={submitState === 'LOADING'}
                value={closeDate ?? ''}
              />
            </label>
            <label htmlFor="close-time" className="text-ink-900 flex-1 font-medium">
              Time
              <Input
                id="close-time"
                step={60}
                type="time"
                className="dark:date-range-input-white mt-1 w-full min-w-36 !text-base"
                onClick={(e) => e.stopPropagation()}
                onChange={(e) => setCloseHoursMinutes(e.target.value)}
                min={'00:00'}
                disabled={submitState === 'LOADING'}
                value={closeHoursMinutes ?? initTime}
              />
            </label>
          </Row>
          {timezone && (
            <span className="text-ink-700 text-sm">
              Times are shown in your local timezone ({timezone}).
            </span>
          )}
        </Col>
      )}
    </Col>
  )
}
