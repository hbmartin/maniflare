import clsx from 'clsx'
import { JSONContent } from '@tiptap/react'
import { RefObject, useEffect, useRef, useState } from 'react'
import { flushSync } from 'react-dom'
import { useSafeLayoutEffect } from 'client-common/hooks/use-safe-layout-effect'
import { Row } from '../layout/row'
import { ShowMoreLessButton } from './show-more-less-button'
import { Content } from './read-content'
import { usePersistentLocalState } from 'web/hooks/use-persistent-local-state'
import { Col } from 'web/components/layout/col' // line height is 26px
const SHOW_COLLAPSE_TRESHOLD = 180

export function CollapsibleContent(props: {
  content: JSONContent | string
  stateKey: string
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
    stateKey,
    defaultCollapse,
    hideCollapse,
    showMorePlacement = 'top',
    fadeClassName = 'from-canvas-0 via-canvas-0',
  } = props
  const [tall, setTall] = useState(false)
  const contentRef = useRef<HTMLDivElement>(null)
  const collapsible = tall && !hideCollapse

  // The content changes height after mount: the rich text renderer loads
  // lazily, and so do images. Follow its natural height, which the collapsed
  // box doesn't limit, and switch in the same frame, before it paints. Text
  // laid out at no width (a hidden parent, or a moment of a full-page
  // capture) is tall for no reason, so that height doesn't count.
  useSafeLayoutEffect(() => {
    const elem = contentRef.current
    if (!elem) return
    const isTall = () => (elem.offsetWidth ? elem.offsetHeight > SHOW_COLLAPSE_TRESHOLD : undefined)
    const first = isTall()
    if (first !== undefined) setTall(first)
    if (typeof ResizeObserver === 'undefined') return
    const observer = new ResizeObserver(() => {
      const next = isTall()
      if (next !== undefined) flushSync(() => setTall(next))
    })
    observer.observe(elem)
    return () => observer.disconnect()
  }, [collapsible])
  if (collapsible) {
    return (
      <ActuallyCollapsibleContent
        content={content}
        contentRef={contentRef}
        mediaSize={mediaSize}
        stateKey={stateKey}
        defaultCollapse={defaultCollapse}
        showMorePlacement={showMorePlacement}
        fadeClassName={fadeClassName}
      />
    )
  }
  return (
    <div ref={contentRef}>
      <Content size={mediaSize} content={content} />
    </div>
  )
}

// Moved to its own component to reduce unnecessary isCollapsed states in local storage
function ActuallyCollapsibleContent(props: {
  content: JSONContent | string
  contentRef: RefObject<HTMLDivElement | null>
  stateKey: string
  showMorePlacement: 'top' | 'bottom'
  fadeClassName: string
  mediaSize: 'sm' | 'md' | 'lg'
  defaultCollapse?: boolean
}) {
  const {
    content,
    contentRef,
    mediaSize,
    stateKey,
    defaultCollapse,
    showMorePlacement,
    fadeClassName,
  } = props
  const [isCollapsed, setCollapsed] = usePersistentLocalState<boolean>(
    defaultCollapse ?? false,
    stateKey
  )
  useEffect(() => {
    if (defaultCollapse !== undefined) setCollapsed(defaultCollapse)
  }, [])

  return (
    <div>
      <div
        style={{ height: isCollapsed ? SHOW_COLLAPSE_TRESHOLD : 'auto' }}
        className="relative w-full overflow-hidden"
      >
        {showMorePlacement === 'top' && (
          <Row className="justify-end gap-2">
            <ShowMoreLessButton
              onClick={() => setCollapsed(!isCollapsed)}
              isCollapsed={isCollapsed}
            />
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
          onClick={() => setCollapsed(!isCollapsed)}
          className="text-primary-600 hover:text-primary-700  hover:font-semibold"
        >
          Show more
        </button>
      )}
    </div>
  )
}
