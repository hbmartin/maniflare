import { Comment } from 'common/comment'
import { useEffect, useState } from 'react'
import { Modal } from 'web/components/layout/modal'
import { Col } from 'web/components/layout/col'
import { Title } from 'web/components/widgets/title'
import { Content } from 'web/components/widgets/read-content'
import { LoadingIndicator } from 'web/components/widgets/loading-indicator'
import { DateTimeTooltip } from '../widgets/datetime-tooltip'
import { DateTime, useDateText } from '../widgets/date-time'
import { api } from 'web/lib/api/api'

type EditHistory = Comment & {
  editCreatedTime: number
}
export const CommentEditHistoryButton = (props: { comment: Comment }) => {
  const { comment } = props
  const [showEditHistory, setShowEditHistory] = useState(false)
  const [edits, setEdits] = useState<EditHistory[] | undefined>(undefined)

  const loadEdits = async () => {
    const data = await api('comment-edits', { commentId: comment.id })

    // created_time is the time the row is created, but the row's content is the content before the edit, aka created_time is when the content is deleted and replaced
    const comments = data.map((edit, i) => {
      const comment = edit.data as Comment
      const editCreatedTime = i === data.length - 1 ? comment.createdTime : data[i + 1].created_time

      return { ...comment, editCreatedTime }
    })

    setEdits(comments)
  }

  useEffect(() => {
    if (showEditHistory && edits === undefined) {
      loadEdits()
    }
  }, [showEditHistory])

  if (!comment.editedTime) return null

  return (
    <>
      <DateTimeTooltip time={comment.editedTime} placement={'top'}>
        <button
          className={
            'text-ink-500 hover:bg-ink-50 mx-1 inline-block whitespace-nowrap rounded-sm px-0.5 text-sm'
          }
          onClick={() => setShowEditHistory(true)}
        >
          (edited) <EditedTime time={comment.editedTime} />
        </button>
      </DateTimeTooltip>
      <Modal size={'md'} open={showEditHistory} setOpen={setShowEditHistory}>
        <div className={'bg-canvas-50 rounded-2xl p-4'}>
          <Title className="w-full text-center">Edit history</Title>
          {!edits ? (
            <LoadingIndicator />
          ) : (
            <Col className="gap-4">
              {edits.map((edit) => (
                <Col key={edit.id} className={'bg-ink-100 gap-2 rounded-xl rounded-tl-none p-2'}>
                  <DateTime
                    time={edit.editCreatedTime}
                    format="date-time"
                    className="text-ink-500 text-sm"
                  />
                  <Content
                    size="sm"
                    className="mt-1 grow"
                    content={edit.content}
                    mentions={edit.mentions}
                  />
                </Col>
              ))}
            </Col>
          )}
        </div>
      </Modal>
    </>
  )
}

// Inside the button, whose tooltip already gives the full date.
function EditedTime(props: { time: number }) {
  const { time } = props
  return <time dateTime={new Date(time).toISOString()}>{useDateText(time)}</time>
}
