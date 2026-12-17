import type { ContractComment } from 'common/comment'
import { textLines } from 'web/lib/util/line-embed'

// Modal headings need a short, readable quote, even for image-only replies.
export function commentExcerpt(comment: Pick<ContractComment, 'content'>) {
  const text =
    textLines(comment.content)
      .map(({ line, embed }) =>
        embed?.kind === 'image' ? '[image]' : embed?.kind === 'video' ? '[video]' : line.trim()
      )
      .filter(Boolean)
      .join(' ') || 'Comment'
  const letters = Array.from(text)
  return letters.length > 160 ? letters.slice(0, 159).join('') + '…' : text
}
