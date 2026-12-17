import clsx from 'clsx'
import { Fragment } from 'react'
import { linkClass, LinkFavicon } from './site-link'
import { isInstanceUrl } from 'common/instance-origin'

// Links in plain text become links: at the start, after a space, or after an
// opening parenthesis, as in "the airport (https://…)". A closing one stays
// text. Mentions are off for now (dev-docs/mentions-composer.md), so @username
// stays text.
const LINK = /(?:^|[\s(])https?:\/\/[-A-Za-z0-9+&@#/%?=~_()|!:,.;]*[-A-Za-z0-9+&@#/%=~_|]/gi

export function Linkify(props: { text: string; className?: string }) {
  const { text, className } = props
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
          {part}
          {links[i]}
        </Fragment>
      ))}
    </span>
  )
}

export const getLinkTarget = (href: string, newTab: boolean) => {
  // Schemes are case-insensitive, and linkify keeps e.g. HTTPS:// as typed.
  if (/^https?:/i.test(href) && !isInstanceUrl(href)) return '_blank'
  return newTab ? '_blank' : '_self'
}
