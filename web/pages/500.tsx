import Link from 'next/link'

import { Col } from 'web/components/layout/col'
import { Page } from 'web/components/layout/page'
import { Title } from 'web/components/widgets/title'

// Served, built ahead of time, when a page fails on the server.
export default function Custom500() {
  return (
    <Page trackPageView={'500'}>
      <div className="flex h-[50vh] flex-col items-center justify-center">
        <Col className="max-w-sm">
          <Title>500: Something went wrong</Title>
          <p>
            The server couldn’t load this page. Try again in a moment, or{' '}
            <Link href="/home" className="text-primary-700 underline">
              go back home
            </Link>
            .
          </p>
        </Col>
      </div>
    </Page>
  )
}
