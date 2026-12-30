import clsx from 'clsx'
import Link from 'next/link'
import { Fragment } from 'react'
import { isInstanceUrl } from 'common/instance-origin'
import { findMentions } from 'common/util/mentions'
import { linkClass, LinkFavicon } from './site-link'

// Links in plain text become links: at the start, after a space, or after an
// opening parenthesis, as in "the airport (https://…)". A closing one stays
// text.
const LINK = /(?:^|[\s(])https?:\/\/[-A-Za-z0-9+&@#/%?=~_()|!:,.;]*[-A-Za-z0-9+&@#/%=~_|]/gi

export function Linkify(props: {
  text: string
  /**
   * The Members it mentions, as saved with it (ADR 0010): each "@name" of
   * theirs links to their profile. Any other stays text.
   */
  mentions?: string[]
  className?: string
}) {
  const { text, mentions, className } = props
  const matches = text.match(LINK) ?? []
  const links = matches.map((match, i) => {
    // Matches are in the form " https://…", "(https://…" or "https://…".
    const lead = match.match(/^[\s(]/)?.[0] ?? ''
    const href = match.slice(lead.length)
    const target = getLinkTarget(href, false)
    return (
      <Fragment key={i}>
        {lead}
        <a
          target={target}
          rel={target === '_blank' ? 'noopener noreferrer ugc' : undefined}
          className={clsx(linkClass, 'text-primary-700')}
          href={href}
        >
          <LinkFavicon href={href} />
          {href}
        </a>
      </Fragment>
    )
  })
  return (
    <span className={clsx(className, 'break-anywhere')}>
      {text.split(LINK).map((part, i) => (
        <Fragment key={i}>
          <TextWithMentions text={part} mentions={mentions} />
          {links[i]}
        </Fragment>
      ))}
    </span>
  )
}

function TextWithMentions({ text, mentions }: { text: string; mentions?: string[] }) {
  if (!mentions?.length) return text
  // A profile's address has the username's own case, which may not be as typed.
  const usernames = new Map(mentions.map((username) => [username.toLowerCase(), username]))
  let end = 0
  const linked = findMentions(text).flatMap(({ index, username }) => {
    const saved = usernames.get(username.toLowerCase())
    if (!saved) return []
    const before = text.slice(end, index)
    end = index + username.length + 1
    return [
      <Fragment key={index}>
        {before}
        <Link href={`/${saved}`} className={clsx(linkClass, 'text-primary-700')}>
          @{username}
        </Link>
      </Fragment>,
    ]
  })
  return (
    <>
      {linked}
      {text.slice(end)}
    </>
  )
}

export const getLinkTarget = (href: string, newTab: boolean) => {
  // Schemes are case-insensitive, and linkify keeps e.g. HTTPS:// as typed.
  if (/^https?:/i.test(href) && !isInstanceUrl(href)) return '_blank'
  return newTab ? '_blank' : '_self'
}
