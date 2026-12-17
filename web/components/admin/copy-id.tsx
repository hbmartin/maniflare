import { CheckIcon, ClipboardDocumentIcon } from '@heroicons/react/20/solid'
import clsx from 'clsx'
import { useEffect, useState } from 'react'

import { copyToClipboard } from 'web/lib/util/copy'

/**
 * An ID an Admin may need to paste somewhere (a query, a bug report): shown
 * small, last, and copied with one click.
 */
export function CopyId(props: { id: string; label?: string; className?: string }) {
  const { id, label = 'ID', className } = props
  const [copied, setCopied] = useState(false)

  useEffect(() => {
    if (!copied) return
    const timer = setTimeout(() => setCopied(false), 2000)
    return () => clearTimeout(timer)
  }, [copied])

  return (
    <span className={clsx('inline-flex', className)}>
      <button
        type="button"
        onClick={() => {
          copyToClipboard(id)
          setCopied(true)
        }}
        // The name starts with what the button shows.
        aria-label={`${id}, copy ${label}`}
        className="text-ink-600 hover:text-ink-900 hover:bg-ink-100 inline-flex min-h-11 items-center gap-1 rounded-sm px-1 text-xs tabular-nums sm:min-h-0"
      >
        <span className="max-w-28 truncate">{id}</span>
        {copied ? (
          <CheckIcon className="h-4 w-4 shrink-0 text-green-700" aria-hidden />
        ) : (
          <ClipboardDocumentIcon className="h-4 w-4 shrink-0" aria-hidden />
        )}
      </button>
      <span role="status" className="sr-only">
        {copied ? `Copied ${label}` : ''}
      </span>
    </span>
  )
}
