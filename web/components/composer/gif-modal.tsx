import { IGif } from '@giphy/js-types'
import clsx from 'clsx'
import { debounce } from 'lodash'
import { useCallback, useEffect, useState } from 'react'
import Masonry from 'react-masonry-css'
import { searchGiphy } from 'web/lib/api/api'
import { Col } from '../layout/col'
import { MODAL_CLASS, Modal } from '../layout/modal'
import { Input } from '../widgets/input'
import { LoadingIndicator } from '../widgets/loading-indicator'

export function GIFModal(props: {
  open: boolean
  setOpen: (open: boolean) => void
  /** Gets the chosen GIF's address. */
  onPick: (url: string) => void
}) {
  const { open, setOpen, onPick } = props
  const [term, setTerm] = useState<string>('')
  const [gifResults, setGifResults] = useState<IGif[]>([])
  const [error, setError] = useState<string | null>(null)
  const [loading, setLoading] = useState<boolean>(false)

  const debouncedSearch = useCallback(
    debounce((term) => {
      setLoading(true)
      searchGiphy({ term, limit: 20 })
        .then((res) => {
          if (res.status === 'success') {
            setGifResults(res.data)
          } else {
            setError(res.data as string)
          }
        })
        .finally(() => {
          setLoading(false)
        })
    }, 250),
    []
  )

  useEffect(() => {
    if (open) debouncedSearch(term)
  }, [term, open])

  return (
    <Modal open={open} setOpen={setOpen}>
      <Col className={clsx(MODAL_CLASS)}>
        <Input
          value={term}
          onChange={(e) => setTerm(e.target.value)}
          className="sticky top-0 h-8 w-full"
        />
        <Col className="h-[60ch]">
          {error && <div className="text-error">{error}</div>}
          {loading && <LoadingIndicator size="lg" />}
          {!loading && gifResults.length > 0 && (
            <Masonry
              breakpointCols={2}
              className="-ml-4 flex h-full overflow-y-auto"
              columnClassName="pl-4 bg-clip-padding"
            >
              {gifResults.map((gif) => (
                <GifButton gif={gif} onPick={onPick} setOpen={setOpen} key={gif.id} />
              ))}
            </Masonry>
          )}
          {!loading && gifResults.length === 0 && (
            <span className="text-ink-500">No gif results</span>
          )}
        </Col>
      </Col>
    </Modal>
  )
}

function GifButton(props: {
  gif: IGif
  onPick: (url: string) => void
  setOpen: (open: boolean) => void
}) {
  const { gif, onPick, setOpen } = props
  const imageUrl = gif.images.original.url

  return (
    <button
      onClick={() => {
        onPick(imageUrl)
        setOpen(false)
      }}
      className="hover:border-primary-500 overflow-none my-1.5 rounded-md border-[3px] border-transparent transition-all hover:shadow-xs"
    >
      <img src={imageUrl} alt={gif.title} width={200} className={'rounded-xs object-contain'} />
    </button>
  )
}
