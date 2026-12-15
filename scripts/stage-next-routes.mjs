import { readFileSync, writeFileSync } from 'node:fs'

const manifest = new URL('../web/.next/routes-manifest.json', import.meta.url)
const output = new URL('../web/.open-next/next-routes-manifest.json', import.meta.url)
const { staticRoutes, dynamicRoutes } = JSON.parse(readFileSync(manifest, 'utf8'))
const patterns = (routes) => routes.map(({ page, regex }) => ({ page, regex }))

// The migration rehearsal ships .open-next to a runner that has no .next.
writeFileSync(
  output,
  JSON.stringify({ staticRoutes: patterns(staticRoutes), dynamicRoutes: patterns(dynamicRoutes) })
)
