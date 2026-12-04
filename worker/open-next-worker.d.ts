// web/.open-next/worker.js, the OpenNext build of the web app. wrangler.jsonc
// aliases it as `open-next-worker`; it exists only after `pnpm build:web`.
declare const worker: {
  fetch(
    request: Request,
    env: unknown,
    ctx: ExecutionContext
  ): Promise<Response>
}
export default worker
