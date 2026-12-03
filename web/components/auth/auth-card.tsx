import Head from 'next/head'
import { ReactNode } from 'react'

import { Col } from 'web/components/layout/col'
import { useInstance } from 'web/lib/instance'

/** The sign-in and onboarding pages' frame: the instance's name over a card. */
export function AuthCard(props: { title: string; children: ReactNode }) {
  const { title, children } = props
  const { name } = useInstance()
  return (
    <Col className="bg-canvas-50 min-h-screen items-center px-4 pt-16">
      <Head>
        <title>{`${title} · ${name}`}</title>
      </Head>
      <Col className="w-full max-w-sm gap-6">
        <div className="text-primary-700 text-center text-3xl font-semibold">
          {name}
        </div>
        <Col className="bg-canvas-0 gap-5 rounded-lg p-6 shadow-md">
          <h1 className="text-ink-900 text-xl font-medium">{title}</h1>
          {children}
        </Col>
      </Col>
    </Col>
  )
}

/** Where to go once signed in: a path on this site, or home. */
export function safeNext(next: unknown) {
  // `//host` and `/\host` would leave the site.
  return typeof next === 'string' &&
    next.startsWith('/') &&
    !next.startsWith('//') &&
    !next.startsWith('/\\') &&
    !next.startsWith('/sign-in') &&
    !next.startsWith('/onboarding')
    ? next
    : '/'
}

export const errorMessage = (e: unknown) =>
  e instanceof Error && e.message ? e.message : 'Something went wrong'
