import { useEffect, useState } from 'react'
import Head from 'next/head'

import { Col } from 'web/components/layout/col'
import { Page } from 'web/components/layout/page'
import { PageHeader } from 'web/components/layout/page-header'
import { FindYourWay } from 'web/components/widgets/find-your-way'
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
        <FindYourWay />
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
