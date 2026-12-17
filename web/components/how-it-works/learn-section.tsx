import clsx from 'clsx'
import Link from 'next/link'
import type { ReactNode } from 'react'

import { SECTION_HEADING_CLASS } from 'web/components/layout/section-heading'
import { sectionTitle, type HowItWorksSectionId } from './sections'

/**
 * One section of How it works: its heading is a link to its own anchor, so a
 * Member can copy the address of the part they want to share.
 */
export function LearnSection(props: { id: HowItWorksSectionId; children: ReactNode }) {
  const { id, children } = props
  return (
    <section id={id} aria-labelledby={id + '-title'} className="border-ink-200 border-t py-6">
      <h2 id={id + '-title'} className={SECTION_HEADING_CLASS}>
        <AnchorLink id={id}>{sectionTitle(id)}</AnchorLink>
      </h2>
      <div className="text-ink-800 mt-2 flex flex-col gap-3">{children}</div>
    </section>
  )
}

/** A part of a section, with its own heading. */
export function LearnSubsection(props: {
  title: string
  /** An anchor of its own, for a part other pages link to. */
  id?: string
  children: ReactNode
  className?: string
}) {
  const { title, id, children, className } = props
  const headingId = (id ?? title.toLowerCase().replaceAll(' ', '-')) + '-title'
  return (
    <section id={id} aria-labelledby={headingId} className={clsx('mt-2', className)}>
      <h3 id={headingId} className="text-ink-1000 font-semibold">
        {id ? <AnchorLink id={id}>{title}</AnchorLink> : title}
      </h3>
      <div className="mt-1 flex flex-col gap-3">{children}</div>
    </section>
  )
}

function AnchorLink(props: { id: string; children: ReactNode }) {
  return (
    <a
      href={'#' + props.id}
      className="hover:decoration-primary-400 focus-visible:outline-primary-500 rounded-sm decoration-2 underline-offset-4 hover:underline focus-visible:outline-2 focus-visible:outline-offset-2"
    >
      {props.children}
    </a>
  )
}

/** A link to another page from How it works: most readers stay, so no prefetch. */
export function LearnLink(props: { href: string; children: ReactNode }) {
  return (
    <Link
      href={props.href}
      prefetch={false}
      className="text-primary-700 font-semibold underline decoration-1 underline-offset-2 hover:decoration-2"
    >
      {props.children}
    </Link>
  )
}

/** The pages a section leads to, as a row of links. */
export function LearnLinks(props: { children: ReactNode }) {
  return (
    <p className="flex flex-wrap gap-x-5 [&>a]:inline-flex [&>a]:min-h-11 [&>a]:items-center">
      {props.children}
    </p>
  )
}
