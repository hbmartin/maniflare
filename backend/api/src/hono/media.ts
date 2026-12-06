import type { Headers as WorkerHeaders } from '@cloudflare/workers-types'
import type { Context } from 'hono'

import { APIError } from 'common/api/utils'
import { log } from 'shared/monitoring/log'
import { requireMember, type AppEnv } from './auth'

// Uploaded images and PDFs, kept in the MEDIA R2 bucket. Uploading and
// viewing both need a signed-in User: the instance is members-only, so a
// file's link works only for members.

const MAX_BYTES = 20 * 1024 ** 2
const MAX_PDF_BYTES = 2 * 1024 ** 2

// SVG and HTML are refused: they could run script from this origin.
const EXTENSIONS: Record<string, string> = {
  'image/png': 'png',
  'image/jpeg': 'jpg',
  'image/gif': 'gif',
  'image/webp': 'webp',
  'image/avif': 'avif',
  'application/pdf': 'pdf',
}

const KEY = /^user-images\/[\w-]+\/[\w-]+\.[a-z]+$/

/** POST /api/upload: the file in a multipart form field named `file`. */
export async function upload(c: Context<AppEnv>) {
  const { uid } = await requireMember(c)
  // The form is read whole, so its size is checked first.
  const length = Number(c.req.header('content-length'))
  if (!length) throw new APIError(411, 'Send the upload with a Content-Length')
  if (length > MAX_BYTES + 64 * 1024)
    throw new APIError(413, 'File is over 20 MB')
  const file = (await c.req.formData()).get('file')
  if (!file || typeof file === 'string')
    throw new APIError(400, 'Send the file in a form field named "file"')
  const ext = EXTENSIONS[file.type]
  if (!ext)
    throw new APIError(
      400,
      'Upload a PNG, JPEG, GIF, WebP or AVIF image, or a PDF'
    )
  if (file.size > MAX_BYTES) throw new APIError(413, 'File is over 20 MB')
  if (ext === 'pdf' && file.size > MAX_PDF_BYTES)
    throw new APIError(413, 'PDF file is over 2 MB')

  const key = `user-images/${uid}/${crypto.randomUUID()}.${ext}`
  // A buffer, not a stream: R2 needs a stream's length up front.
  await c.env.MEDIA.put(key, await file.arrayBuffer(), {
    httpMetadata: { contentType: file.type },
    customMetadata: { uploadedBy: uid },
  })
  log('uploaded media', { key, size: file.size })
  return c.json({ url: `/media/${key}` })
}

/** GET /media/<key>: an uploaded file, for signed-in Users only. */
export async function serveMedia(c: Context<AppEnv>) {
  await requireMember(c)
  let key: string
  try {
    key = decodeURIComponent(new URL(c.req.url).pathname).slice(
      '/media/'.length
    )
  } catch {
    throw new APIError(400, 'Not a file path')
  }
  if (!KEY.test(key)) throw new APIError(404, 'No such file')
  const object = await c.env.MEDIA.get(key, {
    onlyIf: c.req.raw.headers as unknown as WorkerHeaders,
  })
  if (!object) throw new APIError(404, 'No such file')

  const headers = new Headers()
  object.writeHttpMetadata(headers as unknown as WorkerHeaders)
  headers.set('etag', object.httpEtag)
  // Keys never change content. Private: the response depends on the session.
  headers.set('cache-control', 'private, max-age=31536000, immutable')
  headers.set('x-content-type-options', 'nosniff')
  headers.set('content-security-policy', "default-src 'none'; sandbox")
  // Without a body, the request's If-None-Match (or other condition) matched.
  if (!('body' in object)) return new Response(null, { status: 304, headers })
  return new Response(object.body as ReadableStream, { headers })
}
