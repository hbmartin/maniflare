import { JSONContent } from '@tiptap/react'
import { useEffect, useRef, useState } from 'react'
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
}) {
  const {
    content,
    mediaSize,
    stateKey,
    defaultCollapse,
    hideCollapse,
    showMorePlacement = 'top',
  } = props
  const [shouldAllowCollapseOfContent, setShouldAllowCollapseOfContent] = useState(false)
  const contentRef = useRef<HTMLDivElement>(null)

  // The content can grow after mount: the rich text renderer loads lazily, and
  // so do images. Follow its height until it passes the threshold, and
  // collapse in the same frame, before the full text paints.
  useSafeLayoutEffect(() => {
    const elem = contentRef.current
    if (shouldAllowCollapseOfContent || !elem) return
    const isTall = () => elem.offsetHeight > SHOW_COLLAPSE_TRESHOLD
    if (isTall()) return setShouldAllowCollapseOfContent(true)
    if (typeof ResizeObserver === 'undefined') return
    const observer = new ResizeObserver(() => {
      if (isTall()) flushSync(() => setShouldAllowCollapseOfContent(true))
    })
    observer.observe(elem)
    return () => observer.disconnect()
  }, [shouldAllowCollapseOfContent])
  if (shouldAllowCollapseOfContent && !hideCollapse) {
    return (
      <ActuallyCollapsibleContent
        content={content}
        mediaSize={mediaSize}
        stateKey={stateKey}
        defaultCollapse={defaultCollapse}
        showMorePlacement={showMorePlacement}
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
  stateKey: string
  showMorePlacement: 'top' | 'bottom'
  mediaSize: 'sm' | 'md' | 'lg'
  defaultCollapse?: boolean
}) {
  const { content, mediaSize, stateKey, defaultCollapse, showMorePlacement } = props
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
        <Content size={mediaSize} content={content} />
        {isCollapsed && (
          <Col className="from-canvas-0 via-canvas-0 absolute bottom-0 left-0 right-0 h-12 justify-end bg-linear-to-t via-20% to-transparent" />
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
