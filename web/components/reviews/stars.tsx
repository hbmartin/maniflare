import { StarIcon as StarOutline } from '@heroicons/react/24/outline'
import { StarIcon } from '@heroicons/react/20/solid'
import clsx from 'clsx'
import { range } from 'lodash'
import { useState } from 'react'

export type Rating = 0 | 1 | 2 | 3 | 4 | 5

export const StarRating = (props: {
  rating: Rating
  onClick: (rating: Rating) => void
  className?: string
}) => {
  const { rating, onClick, className } = props
  const [hoverRating, setHoverRating] = useState<number>(0)

  return (
    <div className={clsx('inline-flex align-top', className)}>
      {range(0, 5).map((i) => {
        return (
          <button
            className="relative"
            key={i}
            onClick={(e) => {
              e.stopPropagation()
              e.preventDefault()
              onClick((i + 1) as Rating)
            }}
            onMouseEnter={() => setHoverRating(i + 1)}
            onMouseLeave={() => setHoverRating(0)}
          >
            {(i + 1 <= rating || i + 1 <= hoverRating) && (
              <StarIcon className="absolute h-8 w-8 text-yellow-500" viewBox={`0 0 20 20`} />
            )}
            <StarOutline className="text-ink-300 h-8 w-8" />
          </button>
        )
      })}
    </div>
  )
}

export const StarDisplay = (props: { rating: Rating; className?: string }) => {
  const { rating, className } = props

  return (
    <div className={clsx('inline-flex align-top', className)}>
      {range(0, 5).map((i) => {
        return (
          <div className="relative" key={i}>
            {i + 1 <= rating && (
              <StarIcon className="absolute h-4 w-4 text-yellow-500" viewBox={`0 0 20 20`} />
            )}
            <StarOutline className="text-ink-300 h-4 w-4" />
          </div>
        )
      })}
    </div>
  )
}
