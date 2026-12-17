import {
  arrow,
  autoUpdate,
  flip,
  offset,
  Placement,
  safePolygon,
  shift,
  useFloating,
  useFocus,
  useHover,
  useInteractions,
  useRole,
} from '@floating-ui/react'
import { Transition } from '@headlessui/react'
import clsx from 'clsx'
import { ReactNode, useEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'

// See https://floating-ui.com/docs/react-dom

type TooltipProps = {
  text: string | false | undefined | null | ReactNode
  children: ReactNode
  className?: string
  tooltipClassName?: string
  placement?: Placement
  noTap?: boolean
  noFade?: boolean
  hasSafePolygon?: boolean
  suppressHydrationWarning?: boolean
  autoHideDuration?: number
  /** Puts the trigger in the tab order, so a keyboard can open the tooltip. */
  focusable?: boolean
  /** The trigger's accessible description, for screen readers without hovering. */
  description?: string
}

export function Tooltip({
  text,
  children,
  className,
  tooltipClassName,
  placement = 'top',
  noTap,
  noFade,
  hasSafePolygon,
  suppressHydrationWarning,
  autoHideDuration,
  focusable,
  description,
}: TooltipProps) {
  const arrowRef = useRef(null)
  const [open, setOpen] = useState(false)
  const [mounted, setMounted] = useState(false)

  useEffect(() => {
    setMounted(true)
  }, [])

  // New text restarts the timer, so it shows for the whole duration. Only text
  // that's a string counts: JSX is a new object on every render.
  const textKey = typeof text === 'string' ? text : undefined
  useEffect(() => {
    if (open && autoHideDuration) {
      const timer = setTimeout(() => {
        setOpen(false)
      }, autoHideDuration)
      return () => clearTimeout(timer)
    }
  }, [open, autoHideDuration, textKey])

  const {
    refs,
    floatingStyles,
    middlewareData,
    context,
    placement: actualPlacement,
  } = useFloating({
    open,
    onOpenChange: setOpen,
    whileElementsMounted: autoUpdate,
    placement,
    middleware: [offset(8), flip(), shift({ padding: 4 }), arrow({ element: arrowRef })],
  })

  const { x: arrowX, y: arrowY } = middlewareData.arrow ?? {}

  const { getReferenceProps, getFloatingProps } = useInteractions([
    useHover(context, {
      mouseOnly: noTap,
      handleClose: hasSafePolygon ? safePolygon({ buffer: -0.5 }) : null,
    }),
    // Keyboard focus shows it too, as hover does.
    useFocus(context),
    useRole(context, { role: 'label' }),
  ])

  // which side of tooltip arrow is on. like: if tooltip is top-left, arrow is on bottom of tooltip
  const arrowSide = {
    top: 'bottom',
    right: 'left',
    bottom: 'top',
    left: 'right',
  }[actualPlacement.split('-')[0]] as string

  if (!text) return <>{children}</>

  return (
    <>
      <span
        suppressHydrationWarning={suppressHydrationWarning}
        className={clsx(
          focusable &&
            'focus-visible:outline-primary-500 rounded-sm focus-visible:outline-2 focus-visible:outline-offset-2',
          className
        )}
        ref={refs.setReference}
        // eslint-disable-next-line jsx-a11y/no-noninteractive-tabindex -- a tooltip's trigger takes focus so a keyboard can open it, as the WAI-ARIA tooltip pattern has it
        tabIndex={focusable ? 0 : undefined}
        aria-description={description}
        {...getReferenceProps()}
      >
        {children}
      </span>
      {mounted &&
        createPortal(
          <Transition
            show={open}
            enter="transition-opacity ease-out duration-50"
            enterFrom="opacity-0"
            enterTo="opacity-100"
            leave={noFade ? '' : 'transition-opacity ease-in duration-150'}
            leaveFrom="opacity-100"
            leaveTo="opacity-0"
            as="div"
            role="tooltip"
            ref={refs.setFloating}
            style={floatingStyles}
            className={clsx(
              'text-ink-0 bg-ink-700 z-70 w-max max-w-xs whitespace-normal rounded-sm px-2 py-1 text-center text-sm font-medium',
              tooltipClassName
            )}
            suppressHydrationWarning={suppressHydrationWarning}
            {...getFloatingProps()}
          >
            {text}
            <div
              ref={arrowRef}
              className="bg-ink-700 absolute h-2 w-2 rotate-45"
              style={{
                top: arrowY != null ? arrowY : '',
                left: arrowX != null ? arrowX : '',
                right: '',
                bottom: '',
                [arrowSide]: '-4px',
              }}
            />
          </Transition>,
          document.body
        )}
    </>
  )
}
