import { JSONContent } from '@tiptap/core'
import { useEffect } from 'react'

import { useEvent } from 'client-common/hooks/use-event'
import { MAX_DESCRIPTION_LENGTH } from 'common/contract'
import { TextEditor, useTextEditor } from '../widgets/editor'

export function AboutTextEditor(props: {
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
