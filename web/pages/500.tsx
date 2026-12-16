import Head from 'next/head'
import Link from 'next/link'

import { Col } from 'web/components/layout/col'
import { Page } from 'web/components/layout/page'
import { Row } from 'web/components/layout/row'
import { Title } from 'web/components/widgets/title'
import { useInstance } from 'web/lib/instance'

// Served, built ahead of time, when a page fails on the server.
export default function Custom500() {
  const { name } = useInstance()
  return (
    <Page trackPageView={'500'}>
      <Head>
        <title>{`Something went wrong · ${name}`}</title>
      </Head>
      <Col className="mx-auto w-full max-w-md gap-4 px-4 py-16">
        <Title className="mb-0!">Something went wrong</Title>
        <p className="text-ink-700">
          This page couldn’t load. It’s not something you did: try again in a moment.
        </p>
        <Row>
          <button
            type="button"
            onClick={() => window.location.reload()}
            className="bg-primary-600 hover:bg-primary-700 rounded-md px-4 py-2 font-semibold text-white"
          >
            Try again
          </button>
        </Row>
        <p className="text-ink-700">
          Or go to{' '}
          <Link href="/home" className="text-primary-700 underline">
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
