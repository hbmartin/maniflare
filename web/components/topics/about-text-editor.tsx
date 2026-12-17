import { useEffect } from 'react'

import { useEvent } from 'client-common/hooks/use-event'
import { MAX_DESCRIPTION_LENGTH } from 'common/contract'
import { PlainTextInput, usePlainTextComposer } from '../composer/plain-text-composer'

export function AboutTextEditor(props: {
  initialContent: string | undefined
  setContent: (content: string) => void
}) {
  const { setContent, initialContent } = props
  const composer = usePlainTextComposer({ defaultValue: initialContent ?? '' })

  // Tell the parent as the text changes; it saves on Save.
  const onChange = useEvent(setContent)
  useEffect(() => {
    onChange(composer.value)
  }, [composer.value])

  return (
    <PlainTextInput
      composer={composer}
      label="Topic description"
      size="lg"
      max={MAX_DESCRIPTION_LENGTH}
      placeholder={`Background info, market inclusion criteria, moderation policy.\nBe thorough or don't write at all.`}
      // eslint-disable-next-line jsx-a11y/no-autofocus -- the Member chose to edit
      autoFocus
      className="border-none drop-shadow-md"
    />
  )
}
