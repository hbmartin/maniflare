import clsx from 'clsx'
import { useEffect, useRef, useState } from 'react'
import {
  ArrowTrendingDownIcon,
  ArrowTrendingUpIcon,
  PencilSquareIcon,
} from '@heroicons/react/24/outline'
import toast from 'react-hot-toast'

import { ControlledCarousel, useCarousel } from 'web/components/widgets/carousel'
import { ReadChartAnnotationModal } from 'web/components/annotate-chart'
import { useEvent } from 'client-common/hooks/use-event'
import { Avatar } from 'web/components/widgets/avatar'
import { UserHovercard } from '../user/user-hovercard'
import { DateTime } from 'web/components/widgets/date-time'
import { Tooltip } from 'web/components/widgets/tooltip'
import { type ChartAnnotation } from 'common/chart-annotation'
import { formatPercent } from 'common/util/format'
import { Col } from '../layout/col'
import { Row } from '../layout/row'
import { Button } from '../buttons/button'
import type { PointerMode } from './helpers'
import { useDisplayUserById } from 'web/hooks/use-users'
import { MOD_ACTION_TEXT_CLASS } from '../moderation/mod-action'

export const ChartAnnotations = (props: {
  annotations: ChartAnnotation[]
  hoveredAnnotation?: number | null
  setHoveredAnnotation?: (id: number | null) => void
}) => {
  const { annotations, hoveredAnnotation, setHoveredAnnotation } = props
  const [carouselRef, setCarouselRef] = useState<HTMLDivElement | null>(null)
  const { onScroll, scrollLeft, scrollRight, atFront, atBack } = useCarousel(carouselRef)

  return (
    <ControlledCarousel
      className={clsx('relative', 'max-w-full gap-1')}
      ref={setCarouselRef}
      onScroll={onScroll}
      scrollLeft={scrollLeft}
      scrollRight={scrollRight}
      atFront={atFront}
      atBack={atBack}
    >
      {annotations.map((a) => (
        <ChartAnnotation
          key={a.id}
          annotation={a}
          hovered={a.id === hoveredAnnotation}
          setHoveredAnnotation={setHoveredAnnotation}
          carouselRef={carouselRef}
        />
      ))}
    </ControlledCarousel>
  )
}

const ChartAnnotation = (props: {
  annotation: ChartAnnotation
  hovered: boolean
  setHoveredAnnotation?: (id: number | null) => void
  carouselRef: HTMLDivElement | null
}) => {
  const { annotation, hovered, carouselRef, setHoveredAnnotation } = props
  const { text, user_id, creator_id, id, prob_change, event_time } = annotation
  const displayUser = useDisplayUserById(user_id ?? creator_id)

  const [open, setOpen] = useState(false)
  const ref = useRef<HTMLDivElement>(null)

  const scrollIntoView = useEvent(() => {
    const card = ref.current
    if (!hovered || !carouselRef || !card) return

    const cardLeft = card.offsetLeft
    const cardWidth = card.offsetWidth
    const carouselScrollLeft = carouselRef.scrollLeft
    const carouselWidth = carouselRef.offsetWidth

    const cardRight = cardLeft + cardWidth
    const scrollRight = carouselScrollLeft + carouselWidth

    if (cardLeft < carouselScrollLeft) {
      carouselRef.scroll({ left: cardLeft, behavior: 'smooth' })
    } else if (cardRight > scrollRight) {
      carouselRef.scroll({
        left: cardRight - carouselWidth,
        behavior: 'smooth',
      })
    }
  })

  useEffect(() => {
    if (hovered) scrollIntoView()
  }, [hovered])

  return (
    <Col
      className={clsx(
        'cursor-pointer rounded-md border-2',
        hovered ? 'border-primary-600' : 'dark:border-ink-500 border-ink-200'
      )}
      ref={ref}
      onMouseOver={() => setHoveredAnnotation?.(id)}
      onMouseLeave={() => setHoveredAnnotation?.(null)}
      onClick={() => setOpen(true)}
    >
      <div className={'relative w-[175px] p-1'}>
        <div className={'h-16 overflow-hidden p-1 text-sm'}>
          <UserHovercard userId={user_id ?? creator_id}>
            <Avatar
              avatarUrl={displayUser?.avatarUrl}
              username={displayUser?.username}
              noLink={true}
              size={'2xs'}
              className={'float-left mr-1 mt-0.5'}
            />
          </UserHovercard>
          <span className={'break-anywhere text-sm'}>{text}</span>
        </div>
        <div
          className={clsx(
            'bg-canvas-0 absolute bottom-[0.15rem] right-[0.15rem] justify-end rounded-xs py-0.5',
            prob_change !== null ? 'pl-2 pr-1' : 'px-1'
          )}
        >
          <Row className={'text-ink-600 items-center text-xs'}>
            {prob_change !== null && (
              <Row className={'gap-1'}>
                <Row className="text-ink-700 items-center gap-1 tabular-nums">
                  {prob_change > 0 ? (
                    <ArrowTrendingUpIcon className={'h-3.5 w-3.5'} aria-hidden />
                  ) : (
                    <ArrowTrendingDownIcon className={'h-3.5 w-3.5'} aria-hidden />
                  )}
                  {prob_change > 0 ? '+' : '−'}
                  {formatPercent(Math.abs(prob_change))}
                </Row>{' '}
                on
              </Row>
            )}
            <span className={'ml-1 shrink-0'}>
              <DateTime time={event_time} format="date" />
            </span>
          </Row>
        </div>
      </div>
      {open && (
        <ReadChartAnnotationModal open={open} setOpen={setOpen} chartAnnotation={annotation} />
      )}
    </Col>
  )
}

export const EditChartAnnotationsButton = (props: {
  pointerMode: PointerMode
  setPointerMode: (mode: PointerMode) => void
  // Can only annotate because the user is a mod or admin
  modAction?: boolean
}) => {
  const { pointerMode, setPointerMode, modAction } = props
  const annotating = pointerMode === 'annotate'
  const label = annotating ? 'Stop adding an annotation' : 'Add an annotation'
  return (
    <Button
      color={annotating ? 'indigo' : 'gray-white'}
      aria-label={label}
      aria-pressed={annotating}
      className="min-h-11 min-w-11"
      onClick={() => {
        setPointerMode(annotating ? 'zoom' : 'annotate')
        if (!annotating)
          toast('Click on the chart to add an annotation.', {
            icon: <PencilSquareIcon className={'text-ink-700 h-5 w-5'} aria-hidden />,
          })
      }}
      size={'xs'}
    >
      {/* The icon alone doesn't say what it does: named on hover, as the
          positions button beside it is. */}
      <Tooltip text={label}>
        <PencilSquareIcon
          aria-hidden
          className={clsx('h-5 w-5', modAction && !annotating && MOD_ACTION_TEXT_CLASS)}
        />
      </Tooltip>
    </Button>
  )
}
