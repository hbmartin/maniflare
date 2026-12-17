import { ArrowTopRightOnSquareIcon } from '@heroicons/react/20/solid'

import { Card } from 'web/components/widgets/card'
import { useInstance } from 'web/lib/instance'

const DASHBOARD = 'https://dash.cloudflare.com/?to=/:account/web-analytics'

/**
 * Pageviews and Core Web Vitals are Cloudflare Web Analytics', read in the
 * Cloudflare dashboard. Says whether this instance sends them.
 */
export function WebAnalyticsCard() {
  const { webAnalyticsToken, webAnalyticsExcluded } = useInstance()
  return (
    <Card className="flex flex-col gap-1 p-4">
      <span className="font-semibold">Pageviews and Web Vitals</span>
      <span className="text-ink-600 text-sm">
        {webAnalyticsExcluded
          ? 'Cloudflare Web Analytics is configured. The regional exclusion applies to this visit.'
          : webAnalyticsToken
            ? 'Cloudflare Web Analytics is on. The beacon skips sign-in and Manalinks.'
            : 'Cloudflare Web Analytics is off. Set WEB_ANALYTICS_TOKEN to turn it on.'}
      </span>
      <a
        href={DASHBOARD}
        target="_blank"
        rel="noreferrer"
        className="text-primary-700 inline-flex items-center gap-1 text-sm hover:underline"
      >
        Open Web Analytics in Cloudflare
        <ArrowTopRightOnSquareIcon className="h-4 w-4" aria-hidden />
      </a>
    </Card>
  )
}
