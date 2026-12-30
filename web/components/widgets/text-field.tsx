import clsx from 'clsx'
import {
  type ComponentType,
  type ReactNode,
  type Ref,
  useId,
  useImperativeHandle,
  useRef,
  useState,
} from 'react'
import { CheckCircleIcon, EnvelopeIcon } from '@heroicons/react/20/solid'

import { Button } from 'web/components/buttons/button'
import { useEarlyInput } from 'web/hooks/use-early-input'

type IconType = ComponentType<{ className?: string; 'aria-hidden'?: boolean }>

type TextFieldProps = {
  /** Shown above the field, and its accessible name. */
  label: ReactNode
  value: string
  onChange: (value: string) => void
  type?: 'text' | 'email' | 'url' | 'search' | 'tel' | 'password'
  /** An icon at the field's start. Email fields get an envelope unless this is null. */
  icon?: IconType | null
  /** The line below the field: a hint, or the result of what the Member did. */
  helper?: ReactNode
  /**
   * What's wrong with the value. It replaces the helper only once the Member
   * has left the field, or has submitted (see `submitted`), never while they
   * are still typing the first time.
   */
  error?: string
  /** The form was submitted: show the error even if the field wasn't left. */
  submitted?: boolean
  /** The value went through (an invitation sent, say): a check in the field. */
  success?: boolean
  /** A button joined to the field's end, like Send. */
  action?: {
    label: ReactNode
    type?: 'submit' | 'button'
    onClick?: () => void
    loading?: boolean
    disabled?: boolean
  }
  id?: string
  name?: string
  placeholder?: string
  autoComplete?: string
  inputMode?: 'text' | 'email' | 'url' | 'search' | 'tel' | 'numeric' | 'decimal'
  required?: boolean
  disabled?: boolean
  maxLength?: number
  autoFocus?: boolean
  className?: string
  inputClassName?: string
  inputRef?: Ref<HTMLInputElement>
  onBlur?: () => void
}

/**
 * The one text field: label above, an optional icon, the accent's focus ring,
 * a helper line below that turns into the error after a blur or a submit, an
 * optional attached button and a success check.
 */
export function TextField(props: TextFieldProps) {
  const {
    label,
    value,
    onChange,
    type = 'text',
    helper,
    error,
    submitted,
    success,
    action,
    name,
    placeholder,
    autoComplete,
    inputMode,
    required,
    disabled,
    maxLength,
    autoFocus,
    className,
    inputClassName,
    inputRef,
    onBlur,
  } = props
  const generatedId = useId()
  const id = props.id ?? generatedId
  const helperId = `${id}-helper`
  const input = useRef<HTMLInputElement>(null)
  useImperativeHandle(inputRef, () => input.current!, [])
  useEarlyInput(input, value, onChange)
  const Icon =
    props.icon === null ? undefined : (props.icon ?? (type === 'email' ? EnvelopeIcon : undefined))
  const [left, setLeft] = useState(false)
  // Emptied (after a send, say): the next value is a first try again.
  if (!value && left) setLeft(false)
  const showError = !!error && (left || !!submitted)
  const below = showError ? error : helper

  return (
    <div className={clsx('flex min-w-0 flex-col gap-1.5', className)}>
      <label htmlFor={id} className="text-ink-900 text-sm font-medium">
        {label}
      </label>
      <div className="flex min-w-0">
        <div
          className={clsx(
            'bg-canvas-0 relative flex min-w-0 grow items-center rounded-md ring-1 ring-inset transition-shadow focus-within:ring-2',
            action && 'rounded-r-none',
            showError
              ? 'ring-red-600 focus-within:ring-red-600 dark:ring-red-400'
              : 'ring-ink-300 focus-within:ring-primary-500 hover:ring-ink-400',
            disabled && 'bg-canvas-50 opacity-70'
          )}
        >
          {Icon && (
            <Icon
              className="text-ink-500 pointer-events-none absolute left-3 h-5 w-5"
              aria-hidden
            />
          )}
          <input
            ref={input}
            id={id}
            name={name}
            type={type}
            value={value}
            onChange={(e) => onChange(e.target.value)}
            onBlur={() => {
              if (value) setLeft(true)
              onBlur?.()
            }}
            placeholder={placeholder}
            autoComplete={autoComplete}
            inputMode={inputMode}
            required={required}
            disabled={disabled}
            maxLength={maxLength}
            // eslint-disable-next-line jsx-a11y/no-autofocus -- only where a page opens on this field
            autoFocus={autoFocus}
            aria-invalid={showError || undefined}
            aria-describedby={below ? helperId : undefined}
            className={clsx(
              'text-ink-1000 placeholder:text-ink-500 h-11 w-full min-w-0 border-0 bg-transparent py-2 text-base outline-none focus:ring-0 disabled:cursor-not-allowed sm:text-sm',
              Icon ? 'pl-10' : 'pl-3',
              success ? 'pr-10' : 'pr-3',
              inputClassName
            )}
          />
          {success && (
            <CheckCircleIcon
              className="pointer-events-none absolute right-3 h-5 w-5 text-green-700 dark:text-green-400"
              role="img"
              aria-label="Done"
            />
          )}
        </div>
        {action && (
          <Button
            type={action.type ?? 'submit'}
            onClick={action.onClick}
            loading={action.loading}
            disabled={disabled || action.disabled}
            className="min-h-11 shrink-0 rounded-l-none"
          >
            {action.label}
          </Button>
        )}
      </div>
      {below && (
        <p
          id={helperId}
          className={clsx('text-sm', showError ? 'text-red-700 dark:text-red-400' : 'text-ink-600')}
          // An error interrupts; a success (an invitation sent) is announced
          // when the reader is free.
          role={showError ? 'alert' : success ? 'status' : undefined}
        >
          {below}
        </p>
      )}
    </div>
  )
}

/** The error for an email field, or undefined when it looks like an address. */
export function emailError(value: string) {
  const email = value.trim()
  if (!email) return 'Enter an email address.'
  return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)
    ? undefined
    : 'That doesn’t look like an email address: it should be like name@example.com.'
}
