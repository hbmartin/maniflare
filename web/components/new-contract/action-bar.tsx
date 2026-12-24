import { Button } from '../buttons/button'
import { getMarketType } from './create-contract-types'
import type { FormState } from './contextual-editor-panel'

export function ActionBar(props: {
  state: FormState
  deadline: string
  onSubmit: () => void
  isSubmitting: boolean
  submitButtonText: string
  submitError?: string
  onSaveDraft: () => void
  isSavingDraft: boolean
  /** A cover image is on its way: publishing or saving now would leave it out. */
  isUploading: boolean
}) {
  const {
    state,
    deadline,
    onSubmit,
    isSubmitting,
    submitButtonText,
    submitError,
    onSaveDraft,
    isSavingDraft,
    isUploading,
  } = props
  const { question, outcomeType, probability, visibility } = state
  return (
    <section className="border-ink-200 bg-canvas-50 space-y-3 rounded-2xl border p-4 sm:p-5">
      <h2 className="text-ink-700 text-sm font-semibold">Preview</h2>
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <p className="text-ink-1000 wrap-break-word text-lg font-bold">
            {question.trim() || 'Your question will appear here'}
          </p>
          <p className="text-ink-700 mt-1 text-sm">
            {getMarketType(outcomeType)?.label} ·{' '}
            {visibility === 'public' ? 'Listed in the club' : 'Unlisted'} ·{' '}
            {deadline === 'Never' ? 'No deadline' : 'Closes ' + deadline}
          </p>
        </div>
        {outcomeType === 'BINARY' && (
          <span className="text-primary-700 text-2xl font-bold tabular-nums">
            {probability ?? 50}%
          </span>
        )}
      </div>
      {submitError && (
        <p role="alert" className="text-error wrap-break-word font-semibold">
          {submitError}
        </p>
      )}
      <div className="flex flex-wrap items-center justify-end gap-2">
        <Button
          color="gray-outline"
          className="min-h-12 flex-1 whitespace-nowrap sm:flex-none"
          size="lg"
          onClick={onSaveDraft}
          disabled={isSubmitting || isUploading}
          loading={isSavingDraft}
        >
          Save draft
        </Button>
        <Button
          color="indigo"
          className="min-h-12 flex-auto font-semibold sm:flex-none sm:px-8"
          size="lg"
          onClick={onSubmit}
          loading={isSubmitting}
          disabled={isSavingDraft || isUploading}
        >
          {submitButtonText}
        </Button>
      </div>
      <p className="text-ink-700 text-sm">
        Edits autosave on this device. Save a draft to open it on other devices.
      </p>
    </section>
  )
}
