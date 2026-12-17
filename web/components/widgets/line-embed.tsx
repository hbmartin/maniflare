import { useEffect, useRef, useState, type ComponentType } from 'react'

import { useIsVisible } from 'web/hooks/use-is-visible'
import type { LineEmbed } from 'web/lib/util/line-embed'
import { getLinkTarget } from './linkify'
import { linkClass } from './site-link'

/**
 * What a line that is a lone link shows. Images and video files load
 * natively (lazily, and a video only once played); YouTube, Markets and link
 * previews show as the link until it scrolls into view, then load.
 */
export function LineEmbedView(props: { embed: LineEmbed }) {
  const { embed } = props
  if (embed.kind === 'image')
    return (
      <a
        href={embed.url}
        target="_blank"
        rel="noopener noreferrer ugc"
        className="not-prose my-2 block"
      >
        <img
          src={embed.url}
          alt=""
          loading="lazy"
          decoding="async"
          className="max-h-[400px] max-w-full rounded-md object-contain"
        />
      </a>
    )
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

type RichEmbedProps = { embed: LineEmbed; fallback: React.ReactNode }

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
      {RichEmbed ? <RichEmbed embed={embed} fallback={link} /> : link}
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
