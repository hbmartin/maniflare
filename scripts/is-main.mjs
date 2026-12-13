import { realpathSync } from 'node:fs'
import { fileURLToPath } from 'node:url'

// Node can retain the symlink in either path, depending on how it was started.
export function isMain(url) {
  const entry = process.argv[1]
  if (!entry) return false
  try {
    return realpathSync(fileURLToPath(url)) === realpathSync(entry)
  } catch {
    return false
  }
}
