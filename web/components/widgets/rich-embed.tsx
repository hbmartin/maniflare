import LiteYouTubeEmbed from 'react-lite-youtube-embed'
import 'react-lite-youtube-embed/dist/LiteYouTubeEmbed.css'
import type { ReactNode } from 'react'

import { ContractsGrid } from 'web/components/contract/contracts-grid'
import { useAPIGetter } from 'web/hooks/use-api-getter'
import type { LineEmbed } from 'web/lib/util/line-embed'
import { LinkPreviewCard } from './link-preview-card'

// Loaded once a lone link scrolls into view (line-embed.tsx).

export function RichEmbed(props: { embed: LineEmbed; fallback: ReactNode; image: ReactNode }) {
  const { embed, fallback, image } = props
  if (embed.kind === 'youtube')
    return (
      <div className="not-prose my-2 max-w-xl overflow-hidden rounded-md">
        <LiteYouTubeEmbed id={embed.id} title="YouTube video" noCookie lazyLoad />
      </div>
    )
  if (embed.kind === 'market') return <MarketEmbed slug={embed.market.slug} fallback={fallback} />
  return <LinkEmbed url={embed.url} fallback={fallback} image={image} />
}

function MarketEmbed(props: { slug: string; fallback: ReactNode }) {
  const { slug, fallback } = props
  const { data, error } = useAPIGetter('get-contract', { slug })
  if (error || !data) return <>{fallback}</>
  return (
    <div className="not-prose my-2 font-normal">
      <ContractsGrid contracts={[data]} />
    </div>
  )
}

function LinkEmbed(props: { url: string; fallback: ReactNode; image: ReactNode }) {
  const { url, fallback, image } = props
  const { data } = useAPIGetter('fetch-link-preview', { url })
  // An image whose address doesn't say so; over http it would be mixed content.
  if (data?.isImage && /^https:/i.test(url)) return <>{image}</>
  if (!data?.title) return <>{fallback}</>
  return <LinkPreviewCard preview={{ ...data, url }} />
}
