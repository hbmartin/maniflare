// The client JavaScript budgets from dev-docs/ui-style-guide.md ("Speed"),
// gzipped, in KiB. Two checks read them: scripts/check-client-budget.mjs
// measures the build manifest, and e2e/client-budget.spec.ts what a cold
// browser downloads.
//
// The ceilings come down stage by stage until they reach the targets. Lower
// a ceiling when a change makes room; never raise one to make a change fit.

// Home: everything its first visit downloads (the app's shared code and the
// page's own).
export const HOME_ROUTES = ['/']
export const HOME_CEILING_KIB = 320
export const HOME_TARGET_KIB = 320
// Any other route: what it adds to the shared code.
export const ROUTE_CEILING_KIB = 350
export const ROUTE_TARGET_KIB = 120
