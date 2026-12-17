import { CommandLineIcon } from '@heroicons/react/20/solid'
import clsx from 'clsx'

import { Tooltip } from './tooltip'

// Marks a bet or comment a Member placed by script, through the API.
export function ApiMark(props: { className?: string }) {
  return (
    <Tooltip className={clsx('inline-flex', props.className)} text="Placed through the API">
      <CommandLineIcon
        className="text-ink-500 h-4 w-4"
        role="img"
        aria-label="Placed through the API"
      />
    </Tooltip>
  )
}
