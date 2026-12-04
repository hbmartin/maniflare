import { mergeAttributes } from '@tiptap/core'
import { Link as TiptapLink } from '@tiptap/extension-link'
import NextLink from 'next/link'
import { ReactNode } from 'react'
import { linkClass, LinkFavicon } from 'web/components/widgets/site-link'
import { isInstanceUrl } from 'common/instance-origin'
import { isAnchor, isLocalPath, isSafeUrl } from 'common/util/safe-url'

const LinkComponent = (props: { href: string; children: ReactNode }) => {
  const { href: rawHref, children } = props
  const href = safeHref(rawHref)

  if (isInternal(href)) {
    return (
      <NextLink href={href} className={linkClass} prefetch={false}>
        {children}
      </NextLink>
    )
  }

  return (
    <a
      href={href}
      target="_blank"
      rel="noopener noreferrer ugc"
      className={linkClass}
    >
      <LinkFavicon href={href} />
      {children}
    </a>
  )
}

export const DisplayLink = TiptapLink.extend({
  renderHTML({ HTMLAttributes }) {
    HTMLAttributes.href = safeHref(HTMLAttributes.href)

    // This is used for SSR and copy/paste
    HTMLAttributes.target = isInternal(HTMLAttributes.href) ? '_self' : '_blank'
    delete HTMLAttributes.class // only use our classes (don't duplicate on paste)

    return [
      'a',
      mergeAttributes(this.options.HTMLAttributes, HTMLAttributes),
      0,
    ]
  },

  renderReact(attrs: any, children: ReactNode) {
    return <LinkComponent href={attrs.href}>{children}</LinkComponent>
  },
}).configure({
  openOnClick: false, // stop link opening twice (browser still opens)
  HTMLAttributes: {
    rel: 'noopener ugc',
    class: linkClass,
  },
})

// Allow http(s) absolute URLs, paths on this site, and in-page anchors only.
// Anything else (`//host`, `/\host`, a control character, javascript:,
// data:, …) becomes '#'.
const safeHref = (href: string | undefined | null): string => {
  if (!href) return '#'
  if (isAnchor(href) || isSafeUrl(href, { allowRelative: true })) return href
  return '#'
}

const isInternal = (href: string) =>
  isAnchor(href) || isLocalPath(href) || isInstanceUrl(href)
