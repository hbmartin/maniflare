import { useState } from 'react'

import { Comment, MAX_COMMENT_LENGTH } from 'common/comment'
import { Contract } from 'common/contract'
import { User } from 'common/user'
import { CommentInputTextArea } from 'web/components/comments/comment-input'
import { usePlainTextComposer } from 'web/components/composer/plain-text-composer'
import { Col } from 'web/components/layout/col'
import { Modal } from 'web/components/layout/modal'
import { Title } from 'web/components/widgets/title'
import { api } from 'web/lib/api/api'

export const EditCommentModal = (props: {
  comment: Comment
  onEdited: (edited: Pick<Comment, 'content' | 'mentions'>) => void
  contract: Contract
  open: boolean
  setOpen: (open: boolean) => void
  user: User
}) => {
  const { comment, user, contract, onEdited, open, setOpen } = props
  const [isSubmitting, setIsSubmitting] = useState(false)
  const composer = usePlainTextComposer({ defaultValue: comment.content })

  const submitComment = async () => {
    const content = composer.value.trim()
    if (!content || isSubmitting || content.length > MAX_COMMENT_LENGTH) return
    setIsSubmitting(true)
    try {
      const { mentions } = await api('edit-comment', {
        commentId: comment.id,
        content,
        contractId: contract.id,
      })
      onEdited({ content, mentions })
      setOpen(false)
    } finally {
      setIsSubmitting(false)
    }
  }

  return (
    <Modal open={open} setOpen={setOpen}>
      <Col className={'bg-canvas-50 rounded-md p-4'}>
        <Title>Edit comment</Title>
        <CommentInputTextArea
          // eslint-disable-next-line jsx-a11y/no-autofocus -- the field just opened
          autoFocus
          composer={composer}
          user={user}
          submit={submitComment}
          isSubmitting={isSubmitting}
          mentions={{
            priorityUserIds: [contract.creatorId],
            offerTraders: !!user.role || user.id === contract.creatorId,
          }}
        />
      </Col>
    </Modal>
  )
}
