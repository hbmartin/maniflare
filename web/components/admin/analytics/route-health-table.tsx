import clsx from 'clsx'

import type { RouteHealth } from 'common/api/admin-types'
import { Table } from 'web/components/widgets/table'
import { formatCount, formatMs, formatShare } from './format'

/**
 * Traffic to each API endpoint or page route over the period, busiest first:
 * how much, how much of it failed, and how long it waited on I/O.
 */
export function RouteHealthTable(props: { routes: RouteHealth[]; noun: string }) {
  const { routes, noun } = props
  if (!routes.length)
    return <p className="text-ink-500 text-sm">No {noun} recorded in this period yet.</p>
  return (
    <div className="overflow-x-auto">
      <Table>
        <thead>
          <tr>
            <th>Route</th>
            <th className="text-right">Count</th>
            <th className="text-right">4xx</th>
            <th className="text-right">5xx</th>
            <th className="text-right">Median</th>
            <th className="text-right">95th %</th>
          </tr>
        </thead>
        <tbody>
          {routes.map((route) => (
            <tr key={route.name}>
              <td className="max-w-xs truncate font-mono text-xs" title={route.name}>
                {route.name}
              </td>
              <td className="text-right">{formatCount(route.requests)}</td>
              <td className="text-right">{formatShare(route.clientErrors, route.requests)}</td>
              <td
                className={clsx(
                  'text-right',
                  route.serverErrors > 0 && 'text-scarlet-600 font-semibold'
                )}
              >
                {formatShare(route.serverErrors, route.requests)}
              </td>
              <td className="text-right">{formatMs(route.p50Ms)}</td>
              <td className="text-right">{formatMs(route.p95Ms)}</td>
            </tr>
          ))}
        </tbody>
      </Table>
    </div>
  )
}
