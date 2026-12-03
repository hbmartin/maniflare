# web

The web app: Next.js pages (`pages/`), components (`components/`), hooks
(`hooks/`) and client code (`lib/`), styled with Tailwind. It's deployed
inside the instance's Worker through OpenNext (`yarn build` at the root), and
every page renders on request with `getServerSideProps` and `withServerApi`
(`lib/api/server-api.ts`), which calls the API as the signed-in User.

`yarn dev` at the root runs it with `next dev` beside the API; see
[local development](../dev-docs/local-development.md).
