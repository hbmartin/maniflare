import path from 'node:path'

import { cloudflareTest } from '@cloudflare/vitest-plugin'
import { defineConfig } from 'vitest/config'

export default defineConfig({
  plugins: [
    cloudflareTest({
      wrangler: {
        configPath: path.join(import.meta.dirname, 'wrangler.jsonc'),
      },
      miniflare: {
        bindings: {
          INSTALLER_ORIGIN: 'https://installer.example.test',
          DEPLOY_REPOSITORY: 'https://github.com/example/maniflare-pilot',
          CLOUDFLARE_CLIENT_ID: 'local-test-client',
          CLOUDFLARE_CLIENT_SECRET: 'local-test-secret',
        },
      },
    }),
  ],
  test: {
    name: 'installer',
    root: import.meta.dirname,
    include: ['**/*.test.ts'],
  },
})
