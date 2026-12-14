// Adapted from Keyframery's React/CSS Segmented Control (MIT).
// https://keyframery.com/docs/components/segmented-control
import {
  SegmentedControl as Root,
  SegmentedControlIndicator as Indicator,
  SegmentedControlItem as Item,
} from '@ui-sdk/react/segmented-control'
import clsx from 'clsx'
import {
  Children,
  isValidElement,
  useEffect,
  useState,
  type ComponentProps,
  type ReactNode,
} from 'react'

import styles from './segmented-control.module.css'

export function SegmentedControl({ children, className, ...props }: ComponentProps<typeof Root>) {
  const [ready, setReady] = useState(false)
  useEffect(() => {
    // Give UI SDK time to measure the initial item before enabling travel.
    const timer = setTimeout(() => setReady(true), 150)
    return () => clearTimeout(timer)
  }, [])

  const withIndicator = (content: ReactNode, selected: string | null) => (
    <>
      {content}
      <Indicator aria-hidden className={styles.indicator} data-ready={ready || undefined}>
        <span key={selected} className={styles.surface} data-slot="segmented-control-key" />
        {/* Clipping the copies to the moving key changes the label ink at its edge. */}
        <span className={styles.clip}>
          <span className={clsx(styles.row, styles.copies)} data-orientation={props.orientation}>
            {Children.map(content, (child) =>
              isValidElement<{ children?: ReactNode; className?: unknown }>(child) ? (
                <span
                  data-slot="segmented-control-item-copy"
                  className={clsx(
                    styles.item,
                    typeof child.props.className === 'string' && child.props.className
                  )}
                >
                  {child.props.children}
                </span>
              ) : null
            )}
          </span>
        </span>
      </Indicator>
    </>
  )

  return (
    <Root
      {...props}
      className={
        typeof className === 'function'
          ? (state) => clsx(styles.root, styles.row, className(state))
          : clsx(styles.root, styles.row, className)
      }
    >
      {(state) =>
        withIndicator(typeof children === 'function' ? children(state) : children, state.value)
      }
    </Root>
  )
}

export function SegmentedControlItem({ className, ...props }: ComponentProps<typeof Item>) {
  return (
    <Item
      {...props}
      className={
        typeof className === 'function'
          ? (state) => clsx(styles.item, styles.press, className(state))
          : clsx(styles.item, styles.press, className)
      }
    />
  )
}
