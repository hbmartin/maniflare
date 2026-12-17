import { useEffect, useState } from 'react'
import Head from 'next/head'
import Link from 'next/link'

import { Col } from 'web/components/layout/col'
import { Page } from 'web/components/layout/page'
import { PageHeader } from 'web/components/layout/page-header'
import { useInstance } from 'web/lib/instance'

// The Worker serves this page, with status 404, for any URL that finds
// nothing: one no page matches, and a market or profile that doesn't exist.
export default function Custom404(props: { customText?: string }) {
  const { customText } = props
  const { name } = useInstance()
  const marketShaped = useMarketShapedPath()
  return (
    <Page trackPageView={'404'}>
      <Head>
        <title>{`Page not found · ${name}`}</title>
      </Head>
      <Col className="w-full max-w-xl gap-4 px-4 pb-16 lg:px-8">
        <PageHeader title="Page not found" />
        <p className="text-ink-700">
          {customText ??
            (marketShaped
              ? 'This market may have been deleted, or the link may be mistyped.'
              : 'Nothing lives at this address. The link may be mistyped or out of date.')}
        </p>
        <form action="/" method="get" role="search" className="flex gap-2">
          <label htmlFor="not-found-search" className="sr-only">
            Search markets
          </label>
          <input
            id="not-found-search"
            name="q"
            type="search"
            placeholder="Search markets"
            className="border-ink-300 bg-canvas-0 focus:border-primary-500 focus:ring-primary-500 min-h-11 min-w-0 flex-1 rounded-md border px-3 py-2"
          />
          <button
            type="submit"
            className="bg-primary-500 hover:bg-primary-solid-hover min-h-11 rounded-md px-4 py-2 font-semibold text-white"
          >
            Search
          </button>
        </form>
        <p className="text-ink-700">
          Or go to{' '}
          <Link href="/" className="text-primary-700 underline">
            Markets
          </Link>{' '}
          or{' '}
          <Link href="/me/bets" className="text-primary-700 underline">
            My bets
          </Link>
          .
        </p>
      </Col>
    </Page>
  )
}

/** Whether the address looks like a market's: /<username>/<market>. */
function useMarketShapedPath() {
  const [marketShaped, setMarketShaped] = useState(false)
  useEffect(() => {
    setMarketShaped(window.location.pathname.split('/').filter(Boolean).length === 2)
  }, [])
  return marketShaped
}
