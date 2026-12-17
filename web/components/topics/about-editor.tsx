import { PencilIcon } from '@heroicons/react/20/solid'
import { JSONContent } from '@tiptap/core'
import dynamic from 'next/dynamic'
import { useState } from 'react'
import { Button } from '../buttons/button'
import { JSONEmpty } from 'web/lib/util/rich-text'
import { Col } from '../layout/col'
import { Row } from '../layout/row'
import { Content } from '../widgets/read-content'
import { LoadingContent } from '../widgets/loading-content'
import { ModActionBadge, ModActionTag } from '../moderation/mod-action'

// The editor loads only when someone edits the description.
const AboutTextEditor = dynamic(
  () => import('./about-text-editor').then((m) => m.AboutTextEditor),
  {
    loading: LoadingContent,
  }
)

export const AboutEditor = (props: {
  initialContent?: JSONContent | string | undefined
  onSave: (content: JSONContent | string | undefined) => void
  editing: boolean
  setEditing: (editing: boolean) => void
  canEdit: boolean
  // Only editable because the user is a mod
  modAction?: boolean
}) => {
  const { initialContent, onSave, editing, setEditing, canEdit, modAction } = props
  const [content, setContent] = useState(initialContent)

  const isEmpty = !content || JSONEmpty(content)

  return (
    <>
      {editing ? (
        <AboutTextEditor initialContent={content} setContent={setContent} />
      ) : !isEmpty ? (
        <Col className="bg-canvas-0 rounded-2xl p-4">
          <Content content={content} size="lg" />
        </Col>
      ) : null}

      {canEdit &&
        (editing ? (
          <Row className="mt-4 justify-end gap-2">
            {modAction && <ModActionTag className="mr-auto self-center" />}
            <Button
              onClick={() => {
                setEditing(false)
              }}
              color="red"
            >
              Cancel
            </Button>
            <Button
              onClick={() => {
                onSave(content)
                setEditing(false)
              }}
            >
              Save
            </Button>
          </Row>
        ) : (
          <Button
            className="mt-4 gap-1"
            color={modAction ? 'purple' : undefined}
            onClick={() => setEditing(true)}
          >
            {modAction ? <ModActionBadge /> : <PencilIcon className="h-4 w-4" />}
            {isEmpty ? 'Add' : 'Edit'} description
          </Button>
        ))}
    </>
  )
}
