import clsx from 'clsx'
import { JSONContent } from '@tiptap/react'
import { useRef, useState } from 'react'
import { flushSync } from 'react-dom'

import { useSafeLayoutEffect } from 'client-common/hooks/use-safe-layout-effect'
import { Row } from '../layout/row'
import { ShowMoreLessButton } from './show-more-less-button'
import { Content } from './read-content'
import { Col } from 'web/components/layout/col'

const SHOW_COLLAPSE_THRESHOLD = 180

export function CollapsibleContent(props: {
  content: JSONContent | string
  defaultCollapse?: boolean
  hideCollapse?: boolean
  mediaSize: 'sm' | 'md' | 'lg'
  collapseLines?: number
  showMorePlacement?: 'top' | 'bottom'
  // The colour the collapsed text fades into: the background behind it.
  fadeClassName?: string
}) {
  const {
    content,
    mediaSize,
    defaultCollapse = false,
    hideCollapse,
    showMorePlacement = 'top',
    fadeClassName = 'from-canvas-0 via-canvas-0',
  } = props
  const [tall, setTall] = useState(false)
  const [collapseRequested, setCollapseRequested] = useState(defaultCollapse)
  const contentRef = useRef<HTMLDivElement>(null)
  const collapsible = tall && !hideCollapse
  const isCollapsed = collapsible && collapseRequested

  const toggleCollapse = () => setCollapseRequested((previous) => !previous)

  // The content changes height after mount: the rich text renderer loads
  // lazily, and so do images. Measure the same content node inside the
  // clipping box so resizing preserves focus, embeds, and the reader's choice.
  useSafeLayoutEffect(() => {
    const elem = contentRef.current
    if (!elem) return
    const measureTall = () =>
      elem.offsetWidth ? elem.offsetHeight > SHOW_COLLAPSE_THRESHOLD : undefined
    let last = measureTall()
    if (last !== undefined) setTall(last)
    if (typeof ResizeObserver === 'undefined') return
    const observer = new ResizeObserver(() => {
      const next = measureTall()
      // Ignore layout at zero width and switch height before the next paint.
      if (next === undefined || next === last) return
      last = next
      flushSync(() => setTall(next))
    })
    observer.observe(elem)
    return () => observer.disconnect()
  }, [])

  return (
    <div>
      <div
        style={isCollapsed ? { height: SHOW_COLLAPSE_THRESHOLD } : undefined}
        className={clsx('relative w-full', isCollapsed && 'overflow-hidden')}
      >
        {collapsible && showMorePlacement === 'top' && (
          <Row className="justify-end gap-2">
            <ShowMoreLessButton onClick={toggleCollapse} isCollapsed={isCollapsed} />
          </Row>
        )}
        <div ref={contentRef}>
          <Content size={mediaSize} content={content} />
        </div>
        {isCollapsed && (
          <Col
            className={clsx(
              'absolute bottom-0 left-0 right-0 h-12 justify-end bg-linear-to-t via-20% to-transparent',
              fadeClassName
            )}
          />
        )}
      </div>
      {isCollapsed && showMorePlacement === 'bottom' && (
        <button
          onClick={toggleCollapse}
          className="text-primary-600 hover:text-primary-700  hover:font-semibold"
        >
          Show more
        </button>
      )}
    </div>
  )
}
