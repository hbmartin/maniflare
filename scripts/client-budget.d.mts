// Types for client-budget.mjs, for the TypeScript that reads it (e2e).
export declare const HOME_ROUTES: string[]
export declare const HOME_CEILING_KIB: number
export declare const HOME_TARGET_KIB: number
export declare const ROUTE_CEILING_KIB: number
export declare const ROUTE_TARGET_KIB: number
export declare const WARMUP_CEILING_KIB: number
export declare function sharedScripts(manifest: {
  rootMainFiles?: string[]
  pages: Record<string, string[]>
}): Set<string>
