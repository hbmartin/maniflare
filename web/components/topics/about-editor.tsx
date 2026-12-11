import { PencilIcon } from '@heroicons/react/solid'
import { JSONContent } from '@tiptap/core'
import { MAX_DESCRIPTION_LENGTH } from 'common/contract'
import { useEffect, useState } from 'react'
import { Button } from '../buttons/button'
import { JSONEmpty } from '../contract/contract-description'
import { Col } from '../layout/col'
import { Row } from '../layout/row'
import { Content, TextEditor, useTextEditor } from '../widgets/editor'
import { ModActionBadge, ModActionTag } from '../moderation/mod-action'
import { useEvent } from 'client-common/hooks/use-event'

export const AboutEditor = (props: {
  initialContent?: JSONContent | string | undefined
  onSave: (content: JSONContent | string | undefined) => void
  editing: boolean
  setEditing: (editing: boolean) => void
  canEdit: boolean
  // Only editable because the user is a mod
  modAction?: boolean
}) => {
  const { initialContent, onSave, editing, setEditing, canEdit, modAction } =
    props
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
            {modAction ? (
              <ModActionBadge />
            ) : (
              <PencilIcon className="h-4 w-4" />
            )}
            {isEmpty ? 'Add' : 'Edit'} description
          </Button>
        ))}
    </>
  )
}

function AboutTextEditor(props: {
  initialContent: JSONContent | string | undefined
  setContent: (content: JSONContent) => void
}) {
  const { setContent, initialContent } = props

  const editor = useTextEditor({
    size: 'lg',
    max: MAX_DESCRIPTION_LENGTH,
    placeholder: `Background info, question inclusion criteria, moderation policy.\nBe thorough or don't write at all.`,
    defaultValue: initialContent,
    autofocus: true,
  })

  // Follow the editor's own update event. getJSON() is a new object on every
  // render, so an effect depending on it set the parent's state on every
  // render, which re-rendered this editor: a loop.
  const onChange = useEvent(setContent)
  useEffect(() => {
    if (!editor) return
    const update = () => onChange(editor.getJSON())
    update()
    editor.on('update', update)
    return () => {
      editor.off('update', update)
    }
  }, [editor])

  return <TextEditor editor={editor} className="border-none drop-shadow-md" />
}
