import { drizzleAdapter } from '@better-auth/drizzle-adapter'
import { betterAuth } from 'better-auth'
import { cloudflare } from 'better-auth-cloudflare'

import { authPlugins, baseAuthOptions } from './options'

// Loaded only by better-auth's schema generator (`pnpm run auth:generate`), which
// reads the tables this config needs and writes common/src/db/schema/auth.ts.
export const auth = betterAuth({
  ...baseAuthOptions,
  database: drizzleAdapter({}, { provider: 'sqlite' }),
  plugins: [
    cloudflare({ autoDetectIpAddress: false, geolocationTracking: false }),
    ...authPlugins(async () => {}),
  ],
})
