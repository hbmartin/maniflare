import { useContext, useEffect, useState } from 'react'

import { DateFormat, formatAs, formatFullDateTime, msUntilChange } from 'common/util/dates'
import { DateContext, isHydrated } from 'web/lib/member-timezone'

// The date rule's hooks, apart from the tooltips that <DateTime> and
// <DeadlineText> add, so a page can write dates without loading those.

// setTimeout fires at once for a delay past 2^31 - 1 ms (about 24.8 days).
const MAX_DELAY_MS = 2 ** 31 - 1

/**
 * The text of a date, kept current. While the page hydrates, the first render
 * uses the time the page was rendered, so the browser writes the server's
 * text; a date that mounts later starts from now.
 */
export function useDateText(time: number, format: DateFormat = 'past') {
  const { timeZone, renderedAt } = useContext(DateContext)
  const [text, setText] = useState(() =>
    Number.isFinite(time)
      ? formatAs(format, time, isHydrated() ? Date.now() : renderedAt, timeZone)
      : ''
  )
  useEffect(() => {
    if (!Number.isFinite(time)) return
    let timer: ReturnType<typeof setTimeout> | undefined
    const update = () => {
      const now = Date.now()
      setText(formatAs(format, time, now, timeZone))
      const wait = msUntilChange(format, time, now)
      if (wait !== undefined) timer = setTimeout(update, wait)
    }
    update()
    return () => clearTimeout(timer)
  }, [time, format, timeZone])
  return text
}

/**
 * Whether `time` has passed: as of the page's render at first, so the
 * browser hydrates with the server's answer, then kept current.
 */
export function useHasPassed(time: number) {
  const { renderedAt } = useContext(DateContext)
  const [passed, setPassed] = useState(() => time <= renderedAt)
  useEffect(() => {
    let timer: ReturnType<typeof setTimeout> | undefined
    const check = () => {
      const left = time - Date.now()
      setPassed(left <= 0)
      if (left > 0) timer = setTimeout(check, Math.min(left, MAX_DELAY_MS))
    }
    check()
    return () => clearTimeout(timer)
  }, [time])
  return passed
}

/**
 * A date's text in a <time>, with the full date and time on hover: for a
 * date inside a link, where a tooltip can't go, or a page that loads none.
 */
export function TimeText(props: { time: number; format?: DateFormat }) {
  const { time, format } = props
  const text = useDateText(time, format)
  const { timeZone } = useContext(DateContext)
  return (
    <time dateTime={new Date(time).toISOString()} title={formatFullDateTime(time, timeZone)}>
      {text}
    </time>
  )
}
