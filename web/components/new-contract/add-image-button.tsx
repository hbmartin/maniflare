import { PhotoIcon } from '@heroicons/react/24/outline'
import type { Editor } from '@tiptap/react'

import { FileUploadButton } from 'web/components/buttons/file-upload-button'
import type { UploadMutation } from 'web/components/editor/upload-extension'

/** Adds an image to the rules, where the cursor is. */
export function AddImageButton(props: { editor: Editor }) {
  const { editor } = props
  // useTextEditor puts the editor's upload here as it renders.
  const upload = editor.storage.upload?.mutation as UploadMutation | undefined
  const uploading = !!upload?.isLoading
  return (
    <FileUploadButton
      onFiles={(files) => upload?.mutate(files)}
      disabled={uploading}
      className="text-primary-700 hover:bg-primary-50 disabled:text-ink-500 inline-flex min-h-11 items-center gap-1.5 rounded-lg px-2 text-sm font-semibold"
    >
      <PhotoIcon className="h-5 w-5" aria-hidden />
      {uploading ? 'Adding image…' : 'Add image'}
    </FileUploadButton>
  )
}
