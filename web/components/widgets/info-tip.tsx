import clsx from 'clsx'
import { type ReactNode, useId, useRef } from 'react'

import styles from './info-tip.module.css'

/** Short, optional help. Keep the trigger outside labels, links and other buttons. */
export function InfoTip(props: { title: string; children: ReactNode; className?: string }) {
  const { title, children, className } = props
  const id = useId()
  const panel = useRef<HTMLDialogElement>(null)
  return (
    <span className={clsx('inline-flex shrink-0 items-center align-middle', className)}>
      <button
        type="button"
        popoverTarget={id}
        aria-label={'About ' + title}
        className="text-ink-600 hover:bg-primary-50 hover:text-primary-700 focus-visible:outline-primary-500 inline-grid h-8 w-8 place-items-center rounded-full transition-colors focus-visible:outline-solid focus-visible:outline-2"
        onClick={(event) => {
          event.stopPropagation()
          if (!('popover' in HTMLElement.prototype)) panel.current?.showModal()
        }}
      >
        <svg width="18" height="18" viewBox="0 0 20 20" fill="none" aria-hidden>
          <circle cx="10" cy="10" r="8.25" stroke="currentColor" strokeWidth="1.6" />
          <circle cx="10" cy="6.1" r="1.15" fill="currentColor" />
          <path
            d="M9 9h1v5h1"
            stroke="currentColor"
            strokeWidth="1.75"
            strokeLinecap="round"
            strokeLinejoin="round"
          />
        </svg>
      </button>
      <dialog
        ref={panel}
        popover="auto"
        id={id}
        aria-labelledby={id + '-title'}
        className={clsx(
          styles.panel,
          'border-ink-200 bg-canvas-0 text-ink-800 rounded-2xl border p-4 text-left whitespace-normal text-base font-normal normal-case leading-snug tracking-normal shadow-xl'
        )}
      >
        <strong id={id + '-title'} className="text-ink-1000 mb-1 block">
          {title}
        </strong>
        {children}
        <button
          type="button"
          className={clsx(styles.close, 'text-primary-700 mt-2 min-h-10 font-semibold')}
          onClick={() => panel.current?.close()}
        >
          Got it
        </button>
      </dialog>
    </span>
  )
}
