import dynamic from 'next/dynamic'

// The order book's depth chart draws with d3: it comes in its own chunk once
// the order book shows it, not with the market page.
export const DepthChart = dynamic(() => import('./depth-chart-svg').then((m) => m.DepthChart), {
  ssr: false,
})
