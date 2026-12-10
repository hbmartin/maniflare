import { useState } from 'react'

/**
 * Runs one action of a list row at a time, keeping what it says (or why it
 * failed) to show beside the row. `onDone` runs even after a failure:
 * another tab may have changed the row meanwhile.
 */
export function useRowAction(onDone: () => void) {
  const [busy, setBusy] = useState(false)
  const [message, setMessage] = useState<string>()

  const act = async (run: () => Promise<string | void>) => {
    setBusy(true)
    setMessage(undefined)
    try {
      setMessage((await run()) ?? undefined)
    } catch (error) {
      setMessage(error instanceof Error ? error.message : 'Something failed.')
    } finally {
      setBusy(false)
      onDone()
    }
  }

  return { busy, message, act }
}
