import clsx from 'clsx'

/** A bordered card that sets a panel apart from the page around it. */
export function GradientContainer(props: { children: React.ReactNode; className?: string }) {
  const { children, className } = props
  return (
    <div className={clsx('border-ink-200 bg-canvas-0 relative rounded-lg border p-3', className)}>
      {children}
    </div>
  )
}
