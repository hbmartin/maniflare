import Link from 'next/link'
import clsx from 'clsx'

import { InstanceMark, InstanceWordmark } from './instance-mark'

export function ManifoldLogo(props: { className?: string }) {
  return (
    <Link
      href="/"
      prefetch={false}
      className={clsx(
        'text-ink-1000 group flex min-h-11 min-w-0 items-center gap-2.5 rounded-lg',
        props.className
      )}
    >
      <InstanceMark
        className="h-9 w-9"
        crestClassName="transition-transform group-hover:-rotate-12 motion-reduce:transition-none"
      />
      <span className="font-display break-anywhere line-clamp-2 text-[22px] font-extrabold leading-tight tracking-[-0.035em]">
        <InstanceWordmark />
      </span>
    </Link>
  )
}
