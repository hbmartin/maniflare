import { useState } from 'react'

import { dateTimeFormat } from 'common/util/intl'
import { Button } from 'web/components/buttons/button'
import { Modal } from 'web/components/layout/modal'
import { validateDeadline } from 'web/lib/validation/contract-validation'
import { CloseTimeSection } from './close-time-section'
import type { FormState } from './contextual-editor-panel'
import { isLinkedCloseTimePending } from './utils/linked-market-state'

type Deadline = Pick<FormState, 'closeDate' | 'closeHoursMinutes' | 'neverCloses'>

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

export function DeadlineModal({
  state,
  close,
  save,
}: {
  state: FormState
  close: () => void
  save: (deadline: Deadline) => void
}) {
  const [closeDate, setCloseDate] = useState(state.closeDate)
  const [closeHoursMinutes, setCloseHoursMinutes] = useState(state.closeHoursMinutes ?? '23:59')
  const [neverCloses, setNeverCloses] = useState(state.neverCloses)
  const [error, setError] = useState<string>()
  const [edited, setEdited] = useState(false)
  const edit = () => {
    setError(undefined)
    setEdited(true)
  }
  const done = () => {
    if (!edited && isLinkedCloseTimePending(state)) return close()
    const invalid = validateDeadline(closeDate, closeHoursMinutes, state.outcomeType === 'POLL')
    if (invalid) {
      setError(invalid)
      document.getElementById('close-date')?.focus()
      return
    }
    if (edited) save({ closeDate, closeHoursMinutes, neverCloses })
    close()
  }
  return (
    <Modal open onClose={close} setOpen={close} ariaLabel="Close date" adaptToKeyboard>
      <div className="bg-canvas-0 space-y-4 rounded-2xl p-5">
        <h2 className="text-ink-1000 text-xl font-bold">Close date</h2>
        <CloseTimeSection
          inheritedCloseTimePending={!edited && isLinkedCloseTimePending(state)}
          closeDate={closeDate}
          setCloseDate={(date) => {
            edit()
            setCloseDate(date)
          }}
          closeHoursMinutes={closeHoursMinutes}
          setCloseHoursMinutes={(time) => {
            edit()
            setCloseHoursMinutes(time ?? '')
          }}
          outcomeType={state.outcomeType ?? 'BINARY'}
          submitState="EDITING"
          setNeverCloses={(never) => {
            edit()
            setNeverCloses(never)
          }}
          neverCloses={neverCloses}
          initTime="23:59"
        />
        {error && (
          <p role="alert" className="text-scarlet-600 font-semibold">
            {error}
          </p>
        )}
        <div className="flex justify-end gap-2">
          <Button color="gray-outline" className="min-h-11" onClick={close}>
            Cancel
          </Button>
          <Button className="min-h-11 px-5" onClick={done}>
            Done
          </Button>
        </div>
      </div>
    </Modal>
  )
}
