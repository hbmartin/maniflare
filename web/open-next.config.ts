import { defineCloudflareConfig } from '@opennextjs/cloudflare'

// Every page renders on request (getServerSideProps), so no incremental cache.
export default defineCloudflareConfig({})
