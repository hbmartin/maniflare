// A page's route, such as /[username]/[contractSlug], so metrics group the
// renders of one page together rather than by address. A page's
// getServerSideProps puts it in this header (withServerApi in web), and the
// Worker reads and removes it (worker/fetch.ts).

export const PAGE_ROUTE_HEADER = 'x-maniflare-route'

type Params = Record<string, string | string[] | undefined> | undefined

/**
 * `pathname` with each of the route's `params` in place of its value:
 * /alice/my-market with { username: 'alice', contractSlug: 'my-market' } is
 * /[username]/[contractSlug]. A catch-all's segments become [...name].
 */
export function routePattern(pathname: string, params: Params) {
  const segments = pathname.split('?')[0].split('/')
  let from = 1
  for (const [name, value] of Object.entries(params ?? {})) {
    if (value === undefined) continue
    const values = Array.isArray(value) ? value : [value]
    if (!values.length) continue
    const at = findRun(segments, values, from)
    if (at < 0) continue
    const label = Array.isArray(value) ? `[...${name}]` : `[${name}]`
    segments.splice(at, values.length, label)
    from = at + 1
  }
  return segments.join('/') || '/'
}

/** Where `values` appear as consecutive segments, from `from` on; or -1. */
function findRun(segments: string[], values: string[], from: number) {
  for (let i = from; i + values.length <= segments.length; i++) {
    if (values.every((value, j) => decode(segments[i + j]) === value)) return i
  }
  return -1
}

function decode(segment: string) {
  try {
    return decodeURIComponent(segment)
  } catch {
    return segment
  }
}
