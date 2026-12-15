// web/.next/routes-manifest.json, the web app's routes from `next build`.
// wrangler.jsonc aliases it as `next-routes-manifest`; it exists only after
// `pnpm build:web`.
import type { RoutesManifest } from './page-metrics'

declare const manifest: RoutesManifest
export default manifest
