import { useEffect, useRef, useState, type ComponentType } from 'react'

import { useIsVisible } from 'web/hooks/use-is-visible'
import type { LineEmbed } from 'web/lib/util/line-embed'
import { getLinkTarget } from './linkify'
import { linkClass } from './site-link'

/**
 * What a line that is a lone link shows. Images and video files load
 * natively (lazily, and a video only once played); YouTube, Markets and link
 * previews show as the link until it scrolls into view, then load. A preview
 * that finds an image with no extension to say so shows it as an image.
 */
export function LineEmbedView(props: { embed: LineEmbed }) {
  const { embed } = props
  if (embed.kind === 'image') return <ImageEmbed key={embed.url} url={embed.url} />
  if (embed.kind === 'video')
    return (
      // A Member's own clip: there are no captions to offer.
      // eslint-disable-next-line jsx-a11y/media-has-caption
      <video
        src={embed.url}
        preload="none"
        controls
        className="not-prose my-2 max-h-[400px] max-w-full rounded-md"
      />
    )
  return <LazyEmbed embed={embed} />
}

function ImageEmbed(props: { url: string }) {
  const { url } = props
  const [failed, setFailed] = useState(false)
  if (failed) return <EmbedLink url={url} />
  return (
    // Members write no alt text, so the link names what it opens.
    <a
      href={url}
      target="_blank"
      rel="noopener noreferrer ugc"
      aria-label="Image (opens in a new tab)"
      className="not-prose my-2 block"
    >
      <img
        src={url}
        alt=""
        loading="lazy"
        decoding="async"
        onError={() => setFailed(true)}
        className="max-h-[400px] max-w-full rounded-md object-contain"
      />
    </a>
  )
}

type RichEmbedProps = {
  embed: LineEmbed
  fallback: React.ReactNode
  /** What the link shows if its preview finds an image. */
  image: React.ReactNode
}

function LazyEmbed(props: { embed: LineEmbed }) {
  const { embed } = props
  const [seen, setSeen] = useState(false)
  const { ref } = useIsVisible(() => setSeen(true), true)
  const [RichEmbed, setRichEmbed] = useState<ComponentType<RichEmbedProps> | null>(null)
  const mounted = useRef(true)
  useEffect(
    () => () => {
      mounted.current = false
    },
    []
  )

  useEffect(() => {
    if (!seen || RichEmbed) return
    import('./rich-embed').then((m) => {
      if (mounted.current) setRichEmbed(() => m.RichEmbed)
    })
  }, [seen])

  const link = <EmbedLink url={embed.url} />
  return (
    <div ref={ref} className="my-1">
      {RichEmbed ? (
        <RichEmbed
          embed={embed}
          fallback={link}
          image={<ImageEmbed key={embed.url} url={embed.url} />}
        />
      ) : (
        link
      )}
    </div>
  )
}

function EmbedLink(props: { url: string }) {
  const { url } = props
  const target = getLinkTarget(url, false)
  return (
    <a
      href={url}
      target={target}
      rel={target === '_blank' ? 'noopener noreferrer ugc' : undefined}
      className={`${linkClass} text-primary-700`}
    >
      {url}
    </a>
  )
}
