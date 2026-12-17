import { NodeViewWrapper } from '@tiptap/react'
import { XLogoIcon } from 'web/components/icons/x-logo-icon'

import { TiptapTweet } from 'common/util/tiptap-tweet'
import { linkClass } from 'web/components/widgets/site-link'

// Twitter embeds are cut (ADR 0005): a tweet in old content is a link to it.

export const DisplayTweet = TiptapTweet.extend({
  renderReact: (attrs: { tweetId?: unknown }) => <TweetLink tweetId={attrs.tweetId} />,
})

function TweetLink(props: { tweetId?: unknown }) {
  // Stored with a leading 't'.
  const id = typeof props.tweetId === 'string' ? props.tweetId.replace(/^t/, '') : ''
  if (!/^\d+$/.test(id)) return null

  return (
    <NodeViewWrapper className="tiptap-tweet">
      <a
        href={`https://x.com/i/status/${id}`}
        target="_blank"
        rel="noopener noreferrer ugc"
        className={linkClass}
      >
        <XLogoIcon className="mr-1 inline h-4 w-4" />
        View post on X
      </a>
    </NodeViewWrapper>
  )
}
