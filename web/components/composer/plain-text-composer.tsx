import { GifIcon, PhotoIcon } from '@heroicons/react/20/solid'
import clsx from 'clsx'
import { debounce } from 'lodash'
import {
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type ComponentPropsWithoutRef,
  type KeyboardEvent,
  type ReactNode,
  type RefObject,
} from 'react'
import toast from 'react-hot-toast'

import { instanceUrl } from 'common/instance-origin'
import { useEvent } from 'client-common/hooks/use-event'
import { FileUploadButton } from 'web/components/buttons/file-upload-button'
import { Row } from 'web/components/layout/row'
import { LoadingIndicator } from 'web/components/widgets/loading-indicator'
import { proseClass } from 'web/components/widgets/prose'
import {
  getPersistentLocalState,
  removePersistentLocalState,
  setPersistentLocalState,
} from 'web/hooks/use-persistent-local-state'
import { uploadPublicImage } from 'web/lib/api/upload'
import { draftKey } from './draft-keys'
import { GIFModal } from './gif-modal'

// Comments, rules, Topic abouts and reviews are plain text (ADR 0008),
// written here. A link on a line of its own shows as what it points at
// (web/lib/util/line-embed.ts), so images and GIFs go in as their address.

export type PlainTextComposer = {
  value: string
  setValue: (value: string) => void
  isEmpty: boolean
  /** Empties the text and forgets its draft. */
  clear: () => void
  focus: () => void
  /** Puts `text` on a line of its own where the cursor is. */
  insertLine: (text: string) => void
  uploadImages: (files: File[]) => void
  uploading: boolean
  textareaRef: RefObject<HTMLTextAreaElement | null>
}

export function usePlainTextComposer(props: {
  /** Saves a draft under this key while the Member writes. */
  key?: string
  defaultValue?: string
  /** Keeps the text in the caller's state instead (no draft key). */
  controlled?: { value: string; onChange: (value: string) => void }
}): PlainTextComposer {
  const { key, defaultValue, controlled } = props
  const storageKey = key && defaultValue === undefined && !controlled ? draftKey(key) : undefined
  const [ownValue, setOwnValue] = useState(defaultValue ?? '')
  const value = controlled ? controlled.value : ownValue
  const setStateValue = useEvent((text: string) => {
    if (controlled) controlled.onChange(text)
    else setOwnValue(text)
  })
  const [uploading, setUploading] = useState(false)
  const textareaRef = useRef<HTMLTextAreaElement | null>(null)
  const pendingCursor = useRef<number | null>(null)

  // Made once, so a pending save survives re-renders.
  const [save] = useState(() =>
    debounce((storageKey: string, text: string) => {
      if (text.trim()) setPersistentLocalState(storageKey, text)
      else removePersistentLocalState(storageKey)
    }, 500)
  )

  // Whether the composer is open, and on which draft. An upload that ends
  // after either changed is dropped: it would write over the draft as it is
  // now with the text as it was then.
  const mounted = useRef(false)
  const openKey = useRef(storageKey)
  useLayoutEffect(() => {
    mounted.current = true
    openKey.current = storageKey
    return () => {
      mounted.current = false
    }
  }, [storageKey])

  // The server can't see a draft, so it's read once mounted.
  useEffect(() => {
    if (!storageKey) return
    const draft = getPersistentLocalState<unknown>(storageKey)
    if (typeof draft === 'string' && draft) setStateValue(draft)
    return () => {
      save.flush()
    }
  }, [storageKey])

  const setValue = useEvent((text: string) => {
    setStateValue(text)
    // Nothing saves once closed: the last save was flushed then.
    if (storageKey && mounted.current) save(storageKey, text)
  })

  const clear = useEvent(() => {
    save.cancel()
    if (storageKey) removePersistentLocalState(storageKey)
    setStateValue('')
  })

  const focus = useEvent(() => {
    const textarea = textareaRef.current
    if (!textarea) return
    textarea.focus()
    textarea.setSelectionRange(textarea.value.length, textarea.value.length)
  })

  const insertLine = useEvent((text: string) => {
    const textarea = textareaRef.current
    const at = textarea?.selectionEnd ?? value.length
    const before = value.slice(0, at)
    const after = value.slice(at)
    const lead = before && !before.endsWith('\n') ? '\n' : ''
    const trail = after.startsWith('\n') ? '' : '\n'
    const inserted = lead + text + trail
    pendingCursor.current = before.length + inserted.length
    setValue(before + inserted + after)
  })

  // Put the cursor after inserted text once React has written it.
  useLayoutEffect(() => {
    const at = pendingCursor.current
    const textarea = textareaRef.current
    if (at === null || !textarea) return
    pendingCursor.current = null
    textarea.focus()
    textarea.setSelectionRange(at, at)
  }, [value])

  const uploadImages = useEvent(async (files: File[]) => {
    const images = files.filter((file) => file.type.startsWith('image'))
    if (!images.length) return
    const key = storageKey
    setUploading(true)
    try {
      const urls = await Promise.all(images.map((file) => uploadPublicImage('default', file)))
      if (!mounted.current || openKey.current !== key) return
      // One insert: each reads the text as last rendered, so a second would
      // overwrite the first.
      insertLine(urls.map((url) => (url.startsWith('/') ? instanceUrl(url) : url)).join('\n'))
    } catch (e) {
      toast.error(e instanceof Error ? e.message : String(e))
    } finally {
      setUploading(false)
    }
  })

  return {
    value,
    setValue,
    isEmpty: !value.trim(),
    clear,
    focus,
    insertLine,
    uploadImages,
    uploading,
    textareaRef,
  }
}

/** What PlainTextInput gives its textarea, which grows with its text. */
export type PlainTextareaProps = Pick<
  ComponentPropsWithoutRef<'textarea'>,
  | 'id'
  | 'aria-label'
  | 'aria-invalid'
  | 'aria-describedby'
  | 'onPaste'
  | 'onDrop'
  | 'placeholder'
  | 'disabled'
  | 'rows'
  | 'className'
> & {
  value: string
  onValueChange: (value: string) => void
  textareaRef: RefObject<HTMLTextAreaElement | null>
  onKeyDown?: (event: KeyboardEvent) => void
  onBlur?: () => void
}

/**
 * A textarea that grows with its text, with buttons to add an image or a GIF
 * and room for the caller's own (`children`, at the end of the toolbar).
 */
export function PlainTextInput(props: {
  composer: PlainTextComposer
  /** The textarea's accessible name, when no visible label names it. */
  label: string
  id?: string
  placeholder?: string
  size?: 'sm' | 'md' | 'lg'
  max?: number
  rows?: number
  disabled?: boolean
  autoFocus?: boolean
  /** Ctrl/⌘+Enter, or Enter alone with `submitOnEnter`. */
  onSubmit?: () => void
  submitOnEnter?: boolean
  hideToolbar?: boolean
  /** Shows "Add image" in words, not only as an icon. */
  labelImageButton?: boolean
  invalid?: boolean
  describedBy?: string
  className?: string
  onBlur?: () => void
  /** Renders another textarea in the plain one's place (MentionsTextarea). */
  renderTextarea?: (props: PlainTextareaProps) => ReactNode
  children?: ReactNode
}) {
  const {
    composer,
    label,
    id,
    placeholder,
    size = 'md',
    max,
    rows = size === 'sm' ? 2 : 3,
    disabled,
    autoFocus,
    onSubmit,
    submitOnEnter,
    hideToolbar,
    labelImageButton,
    invalid,
    describedBy,
    className,
    onBlur,
    renderTextarea = (props) => <PlainTextarea {...props} />,
    children,
  } = props
  const { value, setValue, textareaRef, uploadImages } = composer
  const [gifOpen, setGifOpen] = useState(false)

  useEffect(() => {
    if (autoFocus) composer.focus()
  }, [autoFocus])

  const submitOnKey = (event: KeyboardEvent) => {
    if (!onSubmit || event.key !== 'Enter' || event.shiftKey || event.nativeEvent.isComposing)
      return
    event.preventDefault()
    onSubmit()
  }

  const over = max !== undefined && value.length > max

  return (
    // matches input styling
    <div
      className={clsx(
        'border-ink-300 bg-canvas-0 focus-within:border-primary-500 focus-within:ring-primary-500 w-full overflow-hidden rounded-lg border shadow-xs transition-colors focus-within:ring-1',
        (invalid || over) && 'border-error!',
        className
      )}
      // Before the textarea sees it: with a name suggested, Enter would pick it.
      onKeyDownCapture={(e) => {
        if (e.target !== textareaRef.current || !(e.ctrlKey || e.metaKey)) return
        submitOnKey(e)
        if (e.defaultPrevented) e.stopPropagation()
      }}
    >
      {renderTextarea({
        textareaRef,
        id,
        'aria-label': label,
        'aria-invalid': invalid || over || undefined,
        'aria-describedby': describedBy,
        value,
        onValueChange: setValue,
        onKeyDown: submitOnEnter ? submitOnKey : undefined,
        onBlur,
        onPaste: (e) => {
          const images = imagesIn(e.clipboardData)
          if (!images.length) return
          e.preventDefault()
          uploadImages(images)
        },
        onDrop: (e) => {
          const images = imagesIn(e.dataTransfer)
          if (!images.length) return
          e.preventDefault()
          uploadImages(images)
        },
        placeholder,
        disabled,
        rows,
        className: clsx(
          proseClass(size),
          'placeholder:text-ink-500 block max-h-[69vh] w-full resize-none overflow-auto border-0 bg-transparent px-4 py-2 focus:ring-0 focus:outline-hidden',
          disabled && 'text-ink-400'
        ),
      })}
      {!hideToolbar && (
        <Row className="text-ink-600 h-8 items-center gap-1 pl-2">
          <ImageButton composer={composer} labelled={labelImageButton} />
          <button
            type="button"
            aria-label="Add GIF"
            className="text-ink-500 hover:text-ink-700 flex min-h-8 min-w-8 items-center justify-center"
            onClick={() => setGifOpen(true)}
          >
            <GifIcon className="h-5 w-5" aria-hidden />
          </button>
          {max !== undefined && value.length > max * 0.9 && (
            <span className={clsx('text-xs', over ? 'text-error' : 'text-ink-500')}>
              {value.length}/{max}
            </span>
          )}
          <div className="grow" />
          {children}
        </Row>
      )}
      <GIFModal open={gifOpen} setOpen={setGifOpen} onPick={composer.insertLine} />
    </div>
  )
}

function PlainTextarea(props: PlainTextareaProps) {
  const { onValueChange, textareaRef, ...textareaProps } = props

  // Grow with the text, up to the container's max height.
  useLayoutEffect(() => {
    const textarea = textareaRef.current
    if (!textarea) return
    textarea.style.height = 'auto'
    textarea.style.height = `${textarea.scrollHeight}px`
  }, [props.value])

  return (
    <textarea
      {...textareaProps}
      ref={textareaRef}
      onChange={(e) => onValueChange(e.target.value)}
    />
  )
}

function ImageButton(props: { composer: PlainTextComposer; labelled?: boolean }) {
  const { composer, labelled } = props
  const { uploading } = composer
  if (labelled)
    return (
      <FileUploadButton
        onFiles={(files) => composer.uploadImages(files)}
        disabled={uploading}
        className="text-primary-700 hover:bg-primary-50 disabled:text-ink-500 inline-flex min-h-8 items-center gap-1.5 rounded-lg px-2 text-sm font-semibold"
      >
        <PhotoIcon className="h-5 w-5" aria-hidden />
        {uploading ? 'Adding image…' : 'Add image'}
      </FileUploadButton>
    )
  return (
    <FileUploadButton
      onFiles={(files) => composer.uploadImages(files)}
      disabled={uploading}
      className="text-ink-500 hover:text-ink-700 relative flex min-h-8 min-w-8 items-center justify-center"
    >
      {uploading ? (
        <LoadingIndicator spinnerClassName="h-4! w-4! border-2!" />
      ) : (
        <PhotoIcon className="h-5 w-5" aria-hidden />
      )}
      <span className="sr-only">Add image</span>
    </FileUploadButton>
  )
}

const imagesIn = (data: DataTransfer | null) =>
  Array.from(data?.files ?? []).filter((file) => file.type.startsWith('image'))
