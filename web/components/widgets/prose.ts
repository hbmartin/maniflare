import clsx from 'clsx'

// also see tailwind.config.js
export const proseClass = (size: 'sm' | 'md' | 'lg') =>
  clsx(
    'prose dark:prose-invert max-w-none leading-relaxed',
    'prose-a:text-primary-700 prose-a:no-underline',
    size === 'sm' ? 'prose-sm' : 'text-md',
    size !== 'lg' && 'prose-p:my-0 prose-ul:my-0 prose-ol:my-0 prose-li:my-0',
    'prose-li:[&>p]:my-0',
    'text-ink-900 prose-blockquote:text-teal-700',
    'break-anywhere'
  )

export const displayProseClass = (size: 'sm' | 'md' | 'lg', className?: string) =>
  clsx(
    'ProseMirror',
    className,
    proseClass(size),
    String.raw`prose-p:empty:after:content-["\00a0"]` // make empty paragraphs have height
  )
