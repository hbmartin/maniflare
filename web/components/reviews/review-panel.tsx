import { DisplayUser } from 'common/api/user-types'
import { User } from 'common/user'
import { formatMoney } from 'common/util/format'
import { useState } from 'react'
import toast from 'react-hot-toast'
import { api, leaveReview } from 'web/lib/api/api'
import { Button } from '../buttons/button'
import { Col } from '../layout/col'
import { Row } from '../layout/row'
import { AmountInput } from '../widgets/amount-input'
import { ChoicesToggleGroup } from '../widgets/choices-toggle-group'
import { PlainTextInput, usePlainTextComposer } from '../composer/plain-text-composer'
import { GradientContainer } from '../widgets/gradient-container'
import { type Rating, StarRating } from './stars'

export const ReviewPanel = (props: {
  marketId: string
  title: string
  author: string
  className?: string
  onSubmit: (rating: Rating) => void
  creatorUser: DisplayUser | undefined
  currentUser: User | null | undefined
  existingReview?: {
    rating: Rating
    content?: string | null
  }
}) => {
  const { marketId, title, author, className, onSubmit, creatorUser, currentUser, existingReview } =
    props
  const [rating, setRating] = useState<Rating>(existingReview?.rating ?? 0)
  const tipChoices = {
    [formatMoney(0)]: 0,
    [formatMoney(25)]: 25,
    [formatMoney(50)]: 50,
    [formatMoney(100)]: 100,
    Custom: 'custom',
  }
  const [tipChoice, setTipChoice] = useState<number | 'custom' | undefined>(0)

  const [customTipAmount, setCustomTipAmount] = useState<number | undefined>(undefined)
  const [isSubmitting, setIsSubmitting] = useState(false)

  const composer = usePlainTextComposer({ defaultValue: existingReview?.content ?? '' })

  const canTip = currentUser && creatorUser && currentUser.id !== creatorUser.id

  const handleTipChoice = (choice: number | string | boolean) => {
    if (typeof choice === 'number' || choice === 'custom') {
      setTipChoice(choice)
      if (choice !== 'custom') {
        setCustomTipAmount(undefined) // Clear custom amount if a predefined is selected
      }
    }
  }

  const getFinalTipAmount = () => {
    if (!canTip) return undefined
    if (tipChoice === 'custom') {
      return customTipAmount
    } else if (typeof tipChoice === 'number') {
      return tipChoice
    } else {
      return undefined
    }
  }

  const handleSubmit = async () => {
    if (rating === 0) return
    setIsSubmitting(true)

    const tipAmountToSend = getFinalTipAmount()
    const reviewData = { marketId, rating, review: composer.value.trim() || undefined }

    try {
      // 1. Submit the review directly
      await leaveReview(reviewData)
      toast.success('Review saved')
      // 2. If tip is selected, send the managram
      if (tipAmountToSend && tipAmountToSend > 0 && creatorUser) {
        await toast
          .promise(
            api('managram', {
              toIds: [creatorUser.id],
              amount: tipAmountToSend,
              message: `Tip for ${title}`,
              token: 'M$',
            }),
            {
              loading: `Sending tip to ${creatorUser.name}...`,
              success: `Sent ${formatMoney(tipAmountToSend)} tip to ${creatorUser.name}`,
              error: (tipError: any) =>
                `Failed to send tip: ${tipError?.message ?? 'Unknown error'}`,
            }
          )
          .catch((tipError) => {
            console.error('Tip sending failed:', tipError)
          })
      }
      onSubmit(rating)
    } catch (reviewError: any) {
      toast.error(`Failed to save review: ${reviewError?.message ?? 'Unknown error'}`)
      console.error('Review submission failed:', reviewError)
    } finally {
      // Always reset loading state regardless of tip success/failure
      setIsSubmitting(false)
    }
  }

  return (
    <GradientContainer className={className}>
      <Col className="gap-4">
        <Col className="items-center gap-2">
          <h2 className="text-primary-500 text-xl">
            {existingReview ? 'Update your rating of' : 'Rate'} {author}
          </h2>
          <span className="text-sm italic">Did they honestly resolve the market?</span>

          <StarRating
            rating={rating}
            onClick={(rating: Rating) => {
              setRating(rating)
            }}
            className="my-3"
          />
        </Col>

        <PlainTextInput
          composer={composer}
          label="Details"
          size="sm"
          placeholder="Add details (optional)"
          hideToolbar
        />

        {canTip && (
          <Col className="w-full gap-2 ">
            <h3 className="text-ink-800 ml-1">Tip {creatorUser?.name}?</h3>
            <ChoicesToggleGroup
              currentChoice={tipChoice}
              choicesMap={tipChoices}
              setChoice={handleTipChoice}
              color="indigo"
              className="self-start"
            />
            {tipChoice === 'custom' && (
              <AmountInput amount={customTipAmount} onChangeAmount={setCustomTipAmount} />
            )}
          </Col>
        )}
        <Row className="items-center justify-end gap-2">
          <Button
            disabled={rating == 0 || isSubmitting}
            loading={isSubmitting}
            onClick={handleSubmit}
          >
            {existingReview ? 'Update' : 'Submit'}
          </Button>
        </Row>
      </Col>
    </GradientContainer>
  )
}
