import { getApiUrl } from 'common/api/utils'

// Uploads go to the instance's own storage (R2) through POST /api/upload,
// which names the file and returns where it is served: /media/<key>, for
// members only.

const MAX_BYTES = 20 * 1024 ** 2
const MAX_PDF_BYTES = 2 * 1024 ** 2

/**
 * Uploads an image (or PDF) and returns its URL. Images over 1 MB are
 * compressed first. `onProgress` gets the fraction sent so far.
 */
export const uploadPublicImage = async (
  _username: string,
  file: File,
  _prefix?: string,
  onProgress?: (progress: number, isRunning: boolean) => void
) => {
  if (file.size > MAX_BYTES) throw new Error('File is over 20 MB')
  if (file.type === 'application/pdf' && file.size > MAX_PDF_BYTES)
    throw new Error('PDF file is over 2MB, please submit a smaller file.')
  if (file.type.startsWith('image/') && file.size > 1024 ** 2)
    file = await compress(file)
  return await send(file, onProgress)
}

// The compressor loads only for an image that needs it: the pages that can
// upload (a market, a comment, a profile) don't download it otherwise. If it
// can't load, as when a deploy since the page loaded took the old build's
// files away, the image goes as it is: the server takes up to 20 MB too.
const compress = async (file: File) => {
  const Compressor = await import('compressorjs').then(
    (module) => module.default,
    () => undefined
  )
  if (!Compressor) return file
  return await new Promise<File>((resolve, reject) => {
    new Compressor(file, {
      quality: 0.6,
      maxHeight: 1920,
      maxWidth: 1920,
      convertSize: 1000000, // if result >1MB turn to jpeg
      success: (result) => resolve(result as File),
      error: (error) => reject(error),
    })
  })
}

// XMLHttpRequest, not fetch: only it reports upload progress.
const send = (
  file: File,
  onProgress?: (progress: number, isRunning: boolean) => void
) =>
  new Promise<string>((resolve, reject) => {
    const request = new XMLHttpRequest()
    request.open('POST', getApiUrl('upload'))
    request.withCredentials = true
    request.upload.onprogress = (e) => {
      if (e.lengthComputable) onProgress?.(e.loaded / e.total, true)
    }
    request.onload = () => {
      let body: { url?: string; message?: string } = {}
      try {
        body = JSON.parse(request.responseText)
      } catch {
        // Not JSON: reported below.
      }
      if (request.status === 200 && body.url) {
        onProgress?.(1, false)
        resolve(body.url)
      } else reject(new Error(body.message ?? `Upload failed (${request.status})`))
    }
    request.onerror = () => reject(new Error('Upload failed'))
    const form = new FormData()
    form.append('file', file)
    request.send(form)
  })
