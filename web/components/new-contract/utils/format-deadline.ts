import { dateTimeFormat } from 'common/util/intl'
import type { FormState } from '../contextual-editor-panel'

/** The close date as the form shows it: Never, a prompt, or the date and time. */
export function formatDeadline(state: FormState) {
  if (state.neverCloses || (!state.closeDate && state.outcomeType === 'POLL')) return 'Never'
  const close = new Date(state.closeDate + 'T' + (state.closeHoursMinutes ?? '23:59'))
  if (!Number.isFinite(close.getTime())) return 'Choose a close date'
  return dateTimeFormat('default', {
    year: 'numeric',
    month: 'short',
    day: 'numeric',
    hour: 'numeric',
    minute: '2-digit',
    timeZoneName: 'short',
  }).format(close)
}
