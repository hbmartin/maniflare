import clsx from 'clsx'
import { type ReactNode } from 'react'

/**
 * The one action of a sign-in or onboarding card, as wide as the card: a
 * flat, ink-outlined button like Home's Resolve. It submits its form unless
 * it has an `onClick`.
 */
export function AuthButton(props: {
  children: ReactNode
  disabled?: boolean
  loading?: boolean
  onClick?: () => void
}) {
  const { children, disabled = false, loading = false, onClick } = props
  return (
    <button
      type={onClick ? 'button' : 'submit'}
      onClick={onClick}
      disabled={disabled || loading}
      aria-busy={loading}
      className={clsx(
        'font-display flex min-h-12 w-full items-center justify-center gap-2 rounded-xl border-2 px-4 py-2 font-extrabold wrap-anywhere disabled:cursor-not-allowed',
        // Busy, it keeps its colour: only a button that can't be pressed yet
        // goes grey.
        disabled && !loading
          ? 'bg-ink-100 border-ink-300 text-ink-600'
          : 'bg-primary-700 dark:bg-primary-500 border-ink-1000 dark:border-ink-300 text-white shadow-(--sticker-shadow-sm)',
        !disabled && !loading && 'hover:bg-primary-solid-hover sticker-press'
      )}
    >
      {loading && (
        <span
          aria-hidden
          className="h-4 w-4 shrink-0 animate-spin rounded-full border-2 border-current border-r-transparent motion-reduce:animate-none"
        />
      )}
      {children}
    </button>
  )
}
