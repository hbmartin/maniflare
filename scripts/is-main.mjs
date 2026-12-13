import { realpathSync } from 'node:fs'
import { pathToFileURL } from 'node:url'

// Whether the module at `url` (its import.meta.url) is the script Node was
// started with. Node resolves symlinks in the main module's import.meta.url but
// not in process.argv[1], so compare the real path: compared as given, a script
// run from a symlinked checkout (macOS /tmp, say) decides it was imported, does
// nothing and exits 0.
export function isMain(url) {
  const entry = process.argv[1]
  if (!entry) return false
  try {
    return url === pathToFileURL(realpathSync(entry)).href
  } catch {
    return false
  }
}
