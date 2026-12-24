import { PhotoIcon } from '@heroicons/react/20/solid'
import { useEffect, useRef, useState } from 'react'

import { useEvent } from 'client-common/hooks/use-event'
import { UPLOAD_IMAGE_EXTENSIONS } from 'common/market-banner'
import { FileUploadButton } from 'web/components/buttons/file-upload-button'
import { uploadPublicImage } from 'web/lib/api/upload'

const IMAGE_TYPES = Object.keys(UPLOAD_IMAGE_EXTENSIONS)
const button =
  'text-primary-700 hover:bg-primary-50 disabled:text-ink-500 inline-flex min-h-11 items-center gap-1.5 rounded-lg px-2 font-semibold'

/** Create's cover image: uploads one, and replaces or removes it. */
export function CoverImageField(props: { value: string | undefined; upload: CoverImageUpload }) {
  const { value, upload } = props
  const { uploading, error } = upload
  return (
    <div className="mt-2">
      <div className="-ml-2 flex flex-wrap items-center gap-x-1">
        <FileUploadButton
          accept={IMAGE_TYPES}
          onFiles={upload.start}
          disabled={uploading}
          className={button}
        >
          <PhotoIcon className="h-5 w-5" aria-hidden />
          {uploading ? 'Uploading…' : value ? 'Replace image' : 'Upload cover image'}
        </FileUploadButton>
        {uploading ? (
          // A way out of an upload that stalls: Create waits for it otherwise.
          <button type="button" className={button} onClick={upload.cancel}>
            Cancel upload
          </button>
        ) : (
          value && (
            <button type="button" className={button} onClick={upload.remove}>
              Remove image
            </button>
          )
        )}
      </div>
      {error && (
        <p role="alert" className="text-error text-sm font-semibold">
          {error}
        </p>
      )}
      <p className="text-ink-600 text-sm">
        An image shows in place of the emoji and across the top of the market’s page. If the market
        is listed, anyone with its link sees the image and the title before signing in.
      </p>
    </div>
  )
}

export type CoverImageUpload = ReturnType<typeof useCoverImageUpload>

/**
 * Uploads the cover image of the form that's open, and gives `setImage` its
 * path. `cancel` drops an upload still on its way, leaving the image as it
 * was: call it when a reset or a draft replaces the form, whose image it was.
 */
export function useCoverImageUpload(setImage: (url: string | undefined) => void) {
  const [uploading, setUploading] = useState(false)
  const [error, setError] = useState<string>()
  // The upload under way. An earlier one, or one cancelled, sets nothing.
  const latest = useRef(0)
  const set = useEvent(setImage)
  useEffect(
    () => () => {
      latest.current++
    },
    []
  )

  const start = async (files: File[]) => {
    const file = files[0]
    if (!file) return
    if (!IMAGE_TYPES.includes(file.type)) {
      setError('Choose a PNG, JPEG, GIF, WebP or AVIF image.')
      return
    }
    const id = ++latest.current
    setError(undefined)
    setUploading(true)
    try {
      const url = await uploadPublicImage('default', file)
      if (latest.current !== id) return
      set(url)
    } catch (e) {
      if (latest.current !== id) return
      setError(e instanceof Error && e.message ? e.message : 'Couldn’t upload that image.')
    }
    setUploading(false)
  }

  const cancel = () => {
    latest.current++
    setUploading(false)
    setError(undefined)
  }

  const remove = () => {
    cancel()
    set(undefined)
  }

  return { uploading, error, start, cancel, remove }
}
