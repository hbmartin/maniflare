# One Worker hosts the web app, API, Durable Objects and jobs

The whole instance ships as a single Cloudflare Worker deployed from the repo root: an OpenNext custom entry sends `/api/*` and `/ws` to a Hono app and everything else to Next.js, and the same entry exports the Durable Objects and Workflow and handles `scheduled()` and `queue()`. We chose this because a "Deploy to Cloudflare" button deploys exactly one Worker, and same-origin `/api` lets the session cookie work without cross-subdomain configuration.

## Considered Options

- **Separate web and API Workers joined by a service binding.** Cleaner build isolation, but it needs two deploy buttons and cross-subdomain cookies, which breaks the one-click deploy goal.
- **Static-export SPA plus an API Worker.** The pages router's dynamic routes and server rendering don't survive `output: 'export'`.

## Consequences

The Workers Paid plan is required: Next.js server rendering does not fit the free plan's CPU and bundle limits. Bundle size and startup time are watched by a CI budget. The first OpenNext build of the pruned web app, with Firebase and Supabase still in it, came to 3.1 MiB gzipped against the Paid plan's 10 MiB. With the API and auth added, on Next.js 16.4.6, the whole Worker is 5.6 MiB gzipped (26.8 MiB uncompressed, 22 MiB of it the Next.js server). The Worker imports the API and the web app only on the first request that needs each, so its startup is almost entirely parsing the script: about 290 ms of CPU on a laptop, against the 1-second startup limit. Next.js stays on 16.4.x until OpenNext supports 16.5: Next.js 16.5.0 reads `functions-config-manifest.json` with a direct `require` that OpenNext 1.20.19 doesn't patch, and every page fails with a 500.

Pages rendered on the server call the API in-process, through a function the Worker registers per request (`common/src/api/in-process.ts`), rather than through a service binding to the Worker itself, which names the Worker and would break when an Operator renames it in the Deploy flow. CI's bundle check (`scripts/check-bundle.mjs`) holds the gzipped upload under 8 MiB and fails when esbuild drops a bare import: `backend/shared` and `common` are marked side-effect free, so a module imported only for what it does when loaded goes missing from the bundle, though not from the tests. At the end of the port the Worker is 7.0 MiB gzipped (31 MiB uncompressed, 24.5 MiB of it the Next.js server) and starts in about 380 ms of CPU on a laptop (`wrangler check startup`).
