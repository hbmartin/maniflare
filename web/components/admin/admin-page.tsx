import { ChevronRightIcon } from '@heroicons/react/20/solid'
import clsx from 'clsx'
import Link from 'next/link'
import type { ReactNode } from 'react'

import { Page } from 'web/components/layout/page'
import { PageHeader } from 'web/components/layout/page-header'
import { SEO } from 'web/components/SEO'

type Crumb = { label: string; href: string }

/**
 * An Admin page: the "Admin ›" breadcrumb (with any steps between, like
 * Members), the page's h1, and a tab title of the same words.
 */
export function AdminPage(props: {
  title: string
  /** One line on what the page is for: its description for search and shares. */
  description: string
  url: string
  trackPageView: string | false
  /** Steps after Admin, before this page. */
  crumbs?: Crumb[]
  width?: 'normal' | 'wide'
  /** At the end of the h1's line. */
  actions?: ReactNode
  className?: string
  children: ReactNode
}) {
  const { title, description, url, trackPageView, crumbs, width, actions, className } = props
  return (
    <Page trackPageView={trackPageView} width={width}>
      <SEO title={title} description={description} url={url} />
      <div className={clsx('flex w-full flex-col gap-6 px-4 pb-10 lg:px-8', className)}>
        <div>
          <AdminBreadcrumb crumbs={crumbs} />
          <PageHeader title={title} className="pb-0 pt-1! lg:pt-1!">
            {actions}
          </PageHeader>
        </div>
        {props.children}
      </div>
    </Page>
  )
}

/** "Admin ›", and any steps after it, back up to the pages above this one. */
function AdminBreadcrumb(props: { crumbs?: Crumb[] }) {
  const crumbs = [{ label: 'Admin', href: '/admin' }, ...(props.crumbs ?? [])]
  return (
    <nav aria-label="Breadcrumb" className="pt-4 lg:pt-8">
      <ol className="text-ink-600 flex flex-wrap items-center text-sm">
        {crumbs.map((crumb) => (
          <li key={crumb.href} className="flex items-center">
            <Link
              href={crumb.href}
              className="hover:text-primary-700 inline-flex min-h-11 items-center hover:underline sm:min-h-0"
            >
              {crumb.label}
            </Link>
            <ChevronRightIcon className="text-ink-400 mx-0.5 h-4 w-4" aria-hidden />
          </li>
        ))}
      </ol>
    </nav>
  )
}
