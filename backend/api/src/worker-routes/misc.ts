import { fetchLinkPreview } from '../fetch-link-preview'
import { searchgiphy } from '../search-giphy'
import type { Handlers } from './types'
import { trackEvents } from '../track-events'

// The editor's helpers: link previews and GIF search. Uploads are a raw
// route (POST /api/upload, GET /media/*) in ../hono/media.
export const miscHandlers: Handlers = {
  'fetch-link-preview': fetchLinkPreview,
  searchgiphy,
  'track-events': trackEvents,
}
