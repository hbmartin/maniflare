import { cloudflareTest } from '@cloudflare/vitest-plugin'
import { defineConfig } from 'vitest/config'

export default defineConfig({
  plugins: [
    cloudflareTest({
      wrangler: {
        configPath: new URL('./wrangler.jsonc', import.meta.url).pathname,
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
    root: import.meta.dirname,
    include: ['**/*.test.ts'],
  },
})
