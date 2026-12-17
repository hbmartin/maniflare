import { CheckCircleIcon, EnvelopeIcon } from '@heroicons/react/20/solid'
import clsx from 'clsx'
import { forwardRef, useId, useState, type ReactNode, type Ref } from 'react'

// TODO(Stage 4, Part E): use the shared text input from web/components/widgets/
// once it merges. This copies its props: label above, a leading icon, the
// accent focus ring, a helper line that shows an error only after blur or
// submit, an attached button and a success check.

/** Why an email address can't be used yet, or nothing. */
export function emailProblem(value: string) {
  const email = value.trim()
  if (!email) return 'Enter an email address.'
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email))
    return 'Enter an email address like name@example.com.'
  return undefined
}

/**
 * An email field. Its `error` shows once the Member has left a filled-in
 * field, or has submitted the form (`submitted`), never while they type
 * their first address. `success` shows with a check until the field changes.
 */
export const EmailField = forwardRef(function EmailField(
  props: {
    label: string
    value: string
    onChange: (value: string) => void
    error?: string
    submitted: boolean
    helper?: ReactNode
    success?: string
    /** Attached at the end of the field: the form's submit button. */
    button?: ReactNode
    disabled?: boolean
  },
  ref: Ref<HTMLInputElement>
) {
  const { label, value, onChange, error, submitted, helper, success, button, disabled } = props
  const id = useId()
  const [left, setLeft] = useState(false)
  const shownError = error && (submitted || (left && value.trim() !== '')) ? error : undefined
  const line = shownError ?? success ?? helper
  return (
    <div className="flex min-w-0 flex-col gap-1.5">
      <label htmlFor={id} className="text-ink-900 text-sm font-semibold">
        {label}
      </label>
      <div className="flex min-w-0 gap-2">
        <div className="relative flex min-w-0 flex-1 items-center">
          <EnvelopeIcon
            aria-hidden
            className="text-ink-600 pointer-events-none absolute left-3 h-5 w-5"
          />
          <input
            ref={ref}
            id={id}
            type="email"
            inputMode="email"
            autoComplete="email"
            autoCapitalize="none"
            spellCheck={false}
            value={value}
            disabled={disabled}
            aria-invalid={!!shownError || undefined}
            aria-describedby={id + '-line'}
            onChange={(e) => onChange(e.target.value)}
            onBlur={() => setLeft(true)}
            className={clsx(
              'bg-canvas-0 placeholder:text-ink-500 h-12 w-full min-w-0 rounded-lg border pl-10 pr-10 text-base transition-colors focus:outline-hidden focus:ring-2 disabled:cursor-not-allowed',
              shownError
                ? 'border-error focus:border-error focus:ring-error'
                : 'border-ink-300 focus:border-primary-500 focus:ring-primary-500'
            )}
          />
          {success && !shownError && (
            <CheckCircleIcon
              aria-hidden
              className="text-primary-700 pointer-events-none absolute right-3 h-5 w-5"
            />
          )}
        </div>
        {button}
      </div>
      {/* Always there, so a new error or success is announced. */}
      <p
        id={id + '-line'}
        role="status"
        className={clsx('text-sm', shownError ? 'text-error' : 'text-ink-600')}
      >
        {line}
      </p>
    </div>
  )
})
