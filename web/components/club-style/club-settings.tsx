import { useRef, useState } from 'react'

import { isBirthday } from 'common/club-badges'
import type { User } from 'common/user'
import { refreshClubBadges } from 'web/components/club-style/club-badges'
import { Row } from 'web/components/layout/row'
import ShortToggle from 'web/components/widgets/short-toggle'
import { useHasLoaded } from 'web/hooks/use-has-loaded'
import { api } from 'web/lib/api/api'
import { playClubSound, setSoundsOn, soundsOn } from 'web/lib/club-sounds'

/** Sounds and buzzes, on or off in this browser. */
export function SoundsSetting() {
  const loaded = useHasLoaded()
  const [on, setOn] = useState<boolean>()
  const shown = on ?? (loaded && soundsOn())
  return (
    <Row className="items-center justify-between gap-3">
      <span>
        Sounds and buzzes
        <span className="text-ink-600 block text-sm">
          Chips when you bet, a drumroll when a market resolves. In this browser.
        </span>
      </span>
      <ShortToggle
        on={shown}
        ariaLabel="Sounds and buzzes"
        setOn={(enabled) => {
          setSoundsOn(enabled)
          setOn(enabled)
          if (enabled) playClubSound('bet')
        }}
      />
    </Row>
  )
}

const MONTHS = [
  'January',
  'February',
  'March',
  'April',
  'May',
  'June',
  'July',
  'August',
  'September',
  'October',
  'November',
  'December',
]

/** The Member's birthday, month and day: the club puts a party hat on them that day. */
export function BirthdaySetting(props: { user: User }) {
  const saved = props.user.birthday && isBirthday(props.user.birthday) ? props.user.birthday : ''
  const [month, setMonth] = useState(saved.slice(0, 2))
  const [day, setDay] = useState(saved.slice(3, 5))
  const [status, setStatus] = useState<BirthdayStatus>()
  const { change } = useBirthdaySaver(setStatus)
  const pick = (nextMonth: string, nextDay: string) => {
    setMonth(nextMonth)
    setDay(nextDay)
    change(nextMonth, nextDay)
  }
  const select =
    'border-ink-300 bg-canvas-0 min-h-11 rounded-lg border px-3 focus:border-primary-500'
  return (
    <fieldset className="flex flex-col gap-2">
      <legend className="mb-1">
        Birthday
        <span className="text-ink-600 block text-sm">
          Members see a party hat on your photo that day. No year needed.
        </span>
      </legend>
      <Row className="items-center gap-2">
        <select
          aria-label="Birthday month"
          className={select}
          value={month}
          onChange={(e) => pick(e.target.value, day)}
        >
          <option value="">Month</option>
          {MONTHS.map((name, i) => (
            <option key={name} value={String(i + 1).padStart(2, '0')}>
              {name}
            </option>
          ))}
        </select>
        <select
          aria-label="Birthday day"
          className={select}
          value={day}
          onChange={(e) => pick(month, e.target.value)}
        >
          <option value="">Day</option>
          {Array.from({ length: 31 }, (_, i) => String(i + 1).padStart(2, '0')).map((d) => (
            <option key={d} value={d}>
              {Number(d)}
            </option>
          ))}
        </select>
        <span role="status" className="text-ink-600 text-sm">
          {status ? STATUS_TEXT[status] : ''}
        </span>
      </Row>
    </fieldset>
  )
}

type BirthdayStatus = 'saved' | 'failed' | 'no-day' | 'no-month' | 'impossible'

const STATUS_TEXT: Record<BirthdayStatus, string> = {
  saved: 'Saved',
  failed: 'Couldn’t save. Try again.',
  'no-day': 'Pick a day too.',
  'no-month': 'Pick a month too.',
  impossible: 'That month doesn’t have that day.',
}

/**
 * Saves the birthday as a whole: only a full date, or none. One save is sent
 * at a time, each after the one before has finished, so they commit in the
 * order made; a save a newer one replaces before it's sent is dropped. Only
 * the newest change's result shows.
 */
function useBirthdaySaver(setStatus: (status: BirthdayStatus | undefined) => void) {
  const changes = useRef(0)
  const saves = useRef(0)
  const queue = useRef<Promise<void>>(Promise.resolve())
  const change = (month: string, day: string) => {
    const thisChange = ++changes.current
    if (month && !day) return setStatus('no-day')
    if (day && !month) return setStatus('no-month')
    const value = month ? `${month}-${day}` : ''
    if (value && !isBirthday(value)) return setStatus('impossible')
    setStatus(undefined)
    const thisSave = ++saves.current
    const latest = () => thisSave === saves.current && thisChange === changes.current
    queue.current = queue.current.then(async () => {
      if (thisSave !== saves.current) return
      try {
        await api('me/update', { birthday: value })
        if (thisSave === saves.current) refreshClubBadges()
        if (latest()) setStatus('saved')
      } catch {
        if (latest()) setStatus('failed')
      }
    })
  }
  return { change }
}
