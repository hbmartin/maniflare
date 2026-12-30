import { useMemo } from 'react'

import { textLines, type LineEmbed } from 'web/lib/util/line-embed'
import { LineEmbedView } from './line-embed'
import { Linkify } from './linkify'
import { displayProseClass } from './prose'

type Block = { text: string } | { embed: LineEmbed }

/**
 * Plain text as its author wrote it (ADR 0008): line breaks kept, links
 * linked, and a line that is nothing but a link shown as what it points at.
 * The names in `mentions`, saved with a comment or a market's rules, link too.
 */
export function Content(props: {
  content: string
  mentions?: string[]
  size: 'sm' | 'md' | 'lg'
  className?: string
}) {
  const { content, mentions, size, className } = props
  const blocks = useMemo(() => toBlocks(content), [content])

  return (
    <div className={displayProseClass(size, className)}>
      {blocks.map((block, index) =>
        'embed' in block ? (
          <LineEmbedView key={index} embed={block.embed} />
        ) : (
          <p key={index} className="whitespace-pre-line">
            <Linkify text={block.text} mentions={mentions} />
          </p>
        )
      )}
    </div>
  )
}

/** Runs of text lines, split where a line embeds something. */
function toBlocks(content: string): Block[] {
  const blocks: Block[] = []
  let text: string[] = []
  // An embed has its own margin: blank lines beside it would add to it.
  const flush = () => {
    while (text.length && !text[0].trim()) text.shift()
    while (text.length && !text[text.length - 1].trim()) text.pop()
    if (text.length) blocks.push({ text: text.join('\n') })
    text = []
  }
  for (const { line, embed } of textLines(content)) {
    if (embed) {
      flush()
      blocks.push({ embed })
    } else text.push(line)
  }
  flush()
  return blocks
}
