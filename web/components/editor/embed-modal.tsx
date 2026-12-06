import { Editor } from '@tiptap/react'
import { useState } from 'react'
import { Button } from '../buttons/button'
import { Col } from '../layout/col'
import { Modal } from '../layout/modal'
import { Row } from '../layout/row'
import { Spacer } from '../layout/spacer'
import toast from 'react-hot-toast'

import { isSafeEmbedUrl } from 'common/util/safe-url'

type EmbedPattern = {
  // Regex should have a single capture group.
  regex: RegExp
  rewrite: (text: string) => string
}

const xPost = /^https?:\/\/(?:twitter|x)\.com\/.*\/status\/(\d+)/

function validatedIframe(html: string) {
  const doc = new DOMParser().parseFromString(html, 'text/html')
  const src = doc.querySelector('iframe')?.getAttribute('src')
  if (!isSafeEmbedUrl(src)) return null
  const iframe = doc.createElement('iframe')
  iframe.setAttribute('src', src)
  return iframe.outerHTML
}

const embedPatterns: EmbedPattern[] = [
  {
    regex: /^(<iframe.*<\/iframe>)$/,
    rewrite: (text: string) => text,
  },
  {
    regex: xPost,
    // Hack: append a leading 't', to prevent tweetId from being interpreted as a number.
    // If it's a number, there may be numeric precision issues.
    rewrite: (id) => `<tiptap-tweet tweetid="t${id}"></tiptap-tweet>`,
  },
  {
    regex: /^https?:\/\/www\.youtube\.com\/watch\?v=([^&]+)/,
    rewrite: (id) =>
      `<iframe src="https://www.youtube.com/embed/${id}"></iframe>`,
  },
  // Also rewrite youtube links like `https://youtu.be/IOlKZDgyQRQ`
  {
    regex: /^https?:\/\/youtu\.be\/([^&]+)/,
    rewrite: (id) =>
      `<iframe src="https://www.youtube.com/embed/${id}"></iframe>`,
  },
  {
    regex: /^https?:\/\/www\.metaculus\.com\/questions\/(\d+)/,
    rewrite: (id) =>
      `<iframe src="https://www.metaculus.com/questions/embed/${id}"></iframe>`,
  },
  // Metaforecast: https://metaforecast.org/questions/kalshi-1ca58f9a-a299-4d69-9984-c11001b130c8
  {
    regex: /^https?:\/\/metaforecast\.org\/questions\/([^\/]+)/,
    rewrite: (id) =>
      `<iframe src="https://metaforecast.org/questions/embed/${id}"></iframe>`,
  },
  {
    regex: /^(https?:\/\/www\.figma\.com\/(?:file|proto)\/[^\/]+\/[^\/]+)/,
    rewrite: (url) =>
      `<iframe src="https://www.figma.com/embed?embed_host=manifold&url=${url}"></iframe>`,
  },
  {
    // Strawpoll: https://strawpoll.com/polls/PbZqoPJelnN
    regex: /^https?:\/\/strawpoll\.com\/polls\/(\w+)/,
    rewrite: (id) =>
      `<iframe src="https://strawpoll.com/embed/polls/${id}"></iframe>`,
  },
  {
    // Tiktok: https://www.tiktok.com/@tiktok/video/6959980000000000001
    regex: /^https?:\/\/www\.tiktok\.com\/@[^\/]+\/video\/(\d+)/,
    rewrite: (id) =>
      `<iframe src="https://www.tiktok.com/embed/v2/${id}"></iframe>`,
  },
  {
    // FRED: https://fred.stlouisfed.org/graph/?g=1dyEg
    regex: /^https?:\/\/fred\.stlouisfed\.org\/graph\/\?(\w+)/,
    rewrite: (id) =>
      `<iframe src="https://fred.stlouisfed.org/graph/graph-landing.php?g=${id}"></iframe>`,
  },
]

const allowedDomains: string[] = ['streamlit.app', 'wikipedia.org']

function isAllowedDomain(url: string) {
  try {
    const { hostname } = new URL(url)
    return allowedDomains.some(
      (allowedDomain) =>
        hostname === allowedDomain || hostname.endsWith('.' + allowedDomain)
    )
  } catch {
    return false
  }
}

function embedCode(text: string) {
  for (const pattern of embedPatterns) {
    const match = text.match(pattern.regex)
    if (match) {
      const html = pattern.rewrite(match[1])
      return pattern.regex === xPost ? html : validatedIframe(html)
    }
  }

  const urlPattern = /^(https?:\/\/.*)/
  const match = text.match(urlPattern)
  // If it's a URL, check against the allowed domains
  if (match && isAllowedDomain(match[1])) {
    return validatedIframe(`<iframe src="${match[1]}"></iframe>`)
  }
  return null
}

export function EmbedModal(props: {
  editor: Editor | null
  open: boolean
  setOpen: (open: boolean) => void
}) {
  const { editor, open, setOpen } = props
  const [input, setInput] = useState('')
  const embed = embedCode(input)
  const isXPost = xPost.test(input)

  return (
    <Modal open={open} setOpen={setOpen}>
      <Col className="bg-canvas-0 gap-2 rounded p-6">
        <label
          htmlFor="embed"
          className="text-ink-700 block text-sm font-medium"
        >
          Embed a YouTube video or page, or link an X post
        </label>
        <input
          type="text"
          name="embed"
          id="embed"
          className="bg-canvas-50 border-ink-300 placeholder:text-ink-300 focus:border-primary-500 focus:ring-primary-500 block w-full rounded-md shadow-sm sm:text-sm"
          placeholder="e.g. https://www.youtube.com/watch?v=dQw4w9WgXcQ"
          value={input}
          onChange={(e) => setInput(e.target.value)}
        />

        {embed && (
          <div className="text-ink-500 text-sm">
            {isXPost ? 'X post link ready' : 'Embed ready'}
          </div>
        )}
        <Spacer h={2} />

        <Row className="gap-2">
          <Button
            color={embed ? 'indigo' : 'gray'}
            style={{ cursor: embed ? 'pointer' : 'not-allowed' }}
            onClick={() => {
              if (editor && embed) {
                editor.chain().insertContent(embed).run()
                setInput('')
                setOpen(false)
              } else {
                toast.error('This embed site is not supported.')
              }
            }}
          >
            {isXPost ? 'Insert link' : 'Embed'}
          </Button>
          <Button
            color="gray"
            onClick={() => {
              setInput('')
              setOpen(false)
            }}
          >
            Cancel
          </Button>
        </Row>
      </Col>
    </Modal>
  )
}
