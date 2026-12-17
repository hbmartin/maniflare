import type { LinkPreview } from 'common/link-preview'
import { isInstanceUrl } from 'common/instance-origin'
import { isSafeUrl } from 'common/util/safe-url'
import { Col } from 'web/components/layout/col'

/** A link with its page's title, description and image. */
export function LinkPreviewCard(props: { preview: LinkPreview }) {
  const { title, image, url, description } = props.preview
  return (
    <div className="border-ink-300 not-prose relative my-2 w-full max-w-100 overflow-hidden rounded-lg border">
      <a
        className="block"
        href={isSafeUrl(url, { allowRelative: true }) ? url : undefined}
        target={isInstanceUrl(url) ? '_self' : '_blank'}
        rel="noopener noreferrer ugc"
      >
        {isSafeUrl(image, { allowRelative: true }) && (
          <img
            className="m-0 h-[200px] w-full object-cover"
            src={image}
            alt=""
            height={200}
            loading="lazy"
          />
        )}
        <Col className="bg-canvas-0 p-2 hover:underline">
          <div className="text-ink-900 line-clamp-2 text-base">{title}</div>
          <div className="text-ink-600 line-clamp-3 text-sm">{description}</div>
        </Col>
      </a>
    </div>
  )
}
