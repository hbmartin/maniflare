/** @type {import('next').NextConfig} */
module.exports = {
  // next dev would otherwise write its own web/AGENTS.md; the repo's
  // AGENTS.md says where Next's docs are.
  agentRules: false,
  productionBrowserSourceMaps: true,
  reactStrictMode: true,
  // eslint config moved - run `next lint` separately in CI
  // Next already imports only the Heroicons a page uses (its
  // optimizePackageImports defaults include @heroicons/react/24 and 20).
  modularizeImports: {
    lodash: {
      transform: 'lodash/{{member}}',
    },
  },
  transpilePackages: ['common'],
  experimental: {
    scrollRestoration: true,
    // Production has no page rewrites. Warm the route code without running
    // signed-in server rendering on every visible link and again on hover.
    // Navigation still runs the proxy and fetches fresh, user-specific data.
    proxyPrefetch: 'strict',
  },
  // Workers serve images as they are: there is no image optimizer.
  images: { unoptimized: true },
  turbopack: {
    rules: {
      '*.svg': {
        loaders: ['@svgr/webpack'],
        as: '*.js',
      },
    },
  },
  webpack: (config) => {
    // Find and remove the default SVG rule
    const fileLoaderRule = config.module.rules.find(
      (rule) => rule.test instanceof RegExp && rule.test.test('.svg')
    )

    if (fileLoaderRule) {
      fileLoaderRule.exclude = /\.svg$/
    }

    // Add SVGR loader for SVG files
    config.module.rules.push({
      test: /\.svg$/,
      use: ['@svgr/webpack'],
    })

    return config
  },
  // In development the page and the API are served apart (`next dev`, and
  // `wrangler dev worker/api-only.ts`): send the API's paths to it. Deployed,
  // the Worker routes them before Next sees them.
  async rewrites() {
    if (process.env.NODE_ENV !== 'development') return []
    const api = process.env.API_ORIGIN ?? 'http://localhost:8787'
    return [
      { source: '/api/:path*', destination: `${api}/api/:path*` },
      { source: '/media/:path*', destination: `${api}/media/:path*` },
    ]
  },
  // Every page: not framed by another site, no type sniffing, the path kept
  // from other sites' referrers, and HTTPS remembered (browsers ignore it
  // over http, so local dev is unaffected). Only frame-ancestors from CSP:
  // a script policy would need nonces through every page.
  async headers() {
    return [
      {
        source: '/:path*',
        headers: [
          { key: 'Content-Security-Policy', value: "frame-ancestors 'self'" },
          { key: 'X-Frame-Options', value: 'SAMEORIGIN' },
          { key: 'X-Content-Type-Options', value: 'nosniff' },
          { key: 'Referrer-Policy', value: 'strict-origin-when-cross-origin' },
          { key: 'Strict-Transport-Security', value: 'max-age=31536000' },
        ],
      },
      // Match the requested address so error pages get the same policy.
      ...['/sign-in', '/onboarding', '/welcome', '/link/:path*'].map((source) => ({
        source,
        headers: [{ key: 'Referrer-Policy', value: 'strict-origin' }],
      })),
    ]
  },
  async redirects() {
    return [
      {
        source: '/login',
        destination: '/sign-in',
        permanent: false,
      },
      {
        source: '/this-month',
        destination: '/?f=closing-this-month&s=most-popular',
        permanent: true,
      },
      {
        source: '/search',
        destination: '/',
        permanent: true,
      },
      {
        source: '/browse/for-you',
        destination: '/',
        permanent: true,
      },
      {
        source: '/find',
        destination: '/',
        permanent: true,
      },
      {
        source: '/groups',
        destination: '/?t=Topics',
        permanent: true,
      },
      {
        source: '/group/:slug*',
        destination: '/topic/:slug*',
        permanent: true,
      },
      {
        source: '/browse/:slug+',
        destination: '/topic/:slug+',
        permanent: false,
      },
      {
        source: '/questions',
        destination: '/',
        permanent: true,
      },
      {
        source: '/:username/portfolio',
        destination: '/:username',
        permanent: false,
      },
      {
        source: '/browse',
        has: [
          {
            type: 'query',
            key: 'topic',
            // Using a named capture group to capture the value of 'topic'
            value: '(?<topic>.*)',
          },
        ],
        permanent: true,
        destination: '/browse/:topic', // Using the captured value here
      },
      // The pages' current addresses (the UI review's Stage 2). Query strings
      // carry over, so old ?tab values still open their tab.
      { source: '/home', destination: '/', permanent: true },
      { source: '/browse', destination: '/', permanent: true },
      { source: '/notifications', destination: '/inbox', permanent: true },
      { source: '/payments', destination: '/send-mana', permanent: true },
      { source: '/me/account', destination: '/settings', permanent: true },
      { source: '/calculator', destination: '/how-it-works#simulator', permanent: true },
      // `club` is a reserved username: /club/calibration is the Club's tab.
      // The lookahead sees the rest of the path, so it checks for "club/".
      {
        source: '/:username((?!club/)[^/]+)/calibration',
        destination: '/:username/performance',
        permanent: true,
      },
      // Stage 3 Part B, the Club: one page, its tabs at /club/<tab>.
      { source: '/explore', destination: '/club', permanent: true },
      { source: '/feed', destination: '/club', permanent: true },
      { source: '/live', destination: '/club', permanent: true },
      { source: '/activity', destination: '/club', permanent: true },
      { source: '/leaderboards', destination: '/club/leaderboard', permanent: true },
      { source: '/club/members', destination: '/club/leaderboard', permanent: true },
      { source: '/calibration', destination: '/club/calibration', permanent: true },
      { source: '/leagues/:path*', destination: '/club/leagues/:path*', permanent: true },
      {
        source: '/',
        has: [{ type: 'query', key: 't', value: 'Users' }],
        destination: '/club/leaderboard',
        permanent: true,
      },
      // Stage 3, Shell and Inbox: Manalinks are an Admin tool.
      { source: '/links', destination: '/admin/manalinks', permanent: true },
      // Stage 5, Admin: one Member page replaced user-info and update-user.
      {
        source: '/admin/user-info',
        has: [{ type: 'query', key: 'userId', value: '(?<userId>[^/&]+)' }],
        destination: '/admin/members/:userId',
        permanent: true,
      },
      { source: '/admin/user-info', destination: '/admin/members', permanent: true },
      { source: '/admin/update-user', destination: '/admin/members', permanent: true },
      // NOTE: add any external redirects at common/envs/constants.ts and update native apps.
    ]
  },
}
