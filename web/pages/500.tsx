import Head from 'next/head'
import Link from 'next/link'

import { Col } from 'web/components/layout/col'
import { Page } from 'web/components/layout/page'
import { PageHeader } from 'web/components/layout/page-header'
import { Row } from 'web/components/layout/row'
import { useInstance } from 'web/lib/instance'

// Served, built ahead of time, when a page fails on the server.
export default function Custom500() {
  const { name } = useInstance()
  return (
    <Page trackPageView={'500'}>
      <Head>
        <title>{`Something went wrong · ${name}`}</title>
      </Head>
      <Col className="w-full max-w-xl gap-4 px-4 pb-16 lg:px-8">
        <PageHeader title="Something went wrong" />
        <p className="text-ink-700">
          This page couldn’t load. It’s not something you did: try again in a moment.
        </p>
        <Row>
          <button
            type="button"
            onClick={() => window.location.reload()}
            className="bg-primary-500 hover:bg-primary-solid-hover min-h-11 rounded-md px-4 py-2 font-semibold text-white"
          >
            Try again
          </button>
        </Row>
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
