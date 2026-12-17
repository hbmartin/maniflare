import dynamic from 'next/dynamic'

import type * as SvgCharts from './svg-charts'

// The charts other features show. They draw with d3, which a page needn't load
// for its first paint: each comes in its own chunk once a page shows it. They
// are drawn to a measured size, so the server renders none of them anyway.

export const SingleValueHistoryChart = dynamic(
  () => import('./svg-charts').then((m) => m.SingleValueHistoryChart),
  { ssr: false }
) as unknown as typeof SvgCharts.SingleValueHistoryChart

export const DoubleDistributionChart = dynamic(
  () => import('./svg-charts').then((m) => m.DoubleDistributionChart),
  { ssr: false }
) as unknown as typeof SvgCharts.DoubleDistributionChart

export { DiagonalPattern } from './diagonal-pattern'
