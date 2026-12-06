import { spawn } from 'node:child_process'
import { StringDecoder } from 'node:string_decoder'

// The command runs in its own process group, so signals from the terminal no
// longer reach it: on any of these the group gets SIGTERM, and SIGKILL if it
// is still running after the grace period or on a second signal. If this
// process exits first (an uncaught exception, say), the group gets SIGKILL.
// SIGKILL to this process can't be caught and leaves the group running.
export const INTERRUPT_SIGNALS = ['SIGHUP', 'SIGINT', 'SIGQUIT', 'SIGTERM']

const SHUTDOWN_TIMEOUT_MS = 2000

// write() holds back a character the output limit cut in two; end() is never
// called, so it is dropped instead of becoming U+FFFD.
const decode = (chunks) =>
  new StringDecoder('utf8').write(Buffer.concat(chunks))

export function runBundleProcess(
  command,
  args,
  { timeoutMs, maxOutputBytes, graceMs, onAbort }
) {
  return new Promise((resolve) => {
    let child
    try {
      child = spawn(command, args, {
        detached: true,
        stdio: ['ignore', 'pipe', 'pipe'],
      })
    } catch (error) {
      resolve({ status: null, signal: null, error, stdout: '', stderr: '' })
      return
    }
    const stdout = []
    const stderr = []
    let abortReason
    let spawnError
    let signalError
    let killTimer
    let shutdownTimer
    let finished = false

    const signalGroup = (signal) => {
      if (!child.pid) return
      try {
        process.kill(-child.pid, signal)
      } catch (error) {
        // The group may have exited just before we tried to signal it.
        if (error.code !== 'ESRCH') signalError = error
      }
    }
    const killOnExit = () => signalGroup('SIGKILL')
    const interrupts = INTERRUPT_SIGNALS.map((signal) => [
      signal,
      () => (abortReason ? kill() : abort(signal)),
    ])

    const finish = (status, signal, cleanupError) => {
      if (finished) return
      finished = true
      clearTimeout(deadline)
      clearTimeout(killTimer)
      clearTimeout(shutdownTimer)
      for (const [signal, listener] of interrupts) process.off(signal, listener)
      process.off('exit', killOnExit)
      resolve({
        status,
        signal,
        error: spawnError,
        abortReason,
        cleanupError,
        stdout: decode(stdout),
        stderr: decode(stderr),
      })
    }

    const unableToConfirmShutdown = (error) => {
      child.stdout?.destroy()
      child.stderr?.destroy()
      child.unref()
      finish(null, null, error)
    }

    const kill = () => {
      clearTimeout(killTimer)
      signalGroup('SIGKILL')
      shutdownTimer ??= setTimeout(() => {
        unableToConfirmShutdown(
          signalError ??
            new Error(
              'The launcher did not exit or its output pipes did not close.'
            )
        )
      }, SHUTDOWN_TIMEOUT_MS)
    }

    const abort = (reason) => {
      if (abortReason) return
      abortReason = reason
      clearTimeout(deadline)
      // Signal first, so nothing onAbort does can keep the group running.
      signalGroup('SIGTERM')
      killTimer = setTimeout(kill, graceMs)
      onAbort?.(reason)
    }

    // Each stream gets the whole limit, as spawnSync's maxBuffer did.
    const capture = (chunks) => {
      let capturedBytes = 0
      return (chunk) => {
        const remaining = maxOutputBytes - capturedBytes
        if (chunk.length > remaining) {
          if (remaining > 0) {
            chunks.push(chunk.subarray(0, remaining))
            capturedBytes += remaining
          }
          abort('output-limit')
          return
        }
        chunks.push(chunk)
        capturedBytes += chunk.length
      }
    }

    const deadline = setTimeout(() => abort('timeout'), timeoutMs)
    for (const [signal, listener] of interrupts) process.on(signal, listener)
    if (child.pid) process.on('exit', killOnExit)
    // Both are null when spawn ran out of file descriptors; 'error' follows.
    child.stdout?.on('data', capture(stdout))
    child.stderr?.on('data', capture(stderr))
    child.on('error', (error) => {
      spawnError = error
    })
    // Descendants can hold these pipes open after the launcher exits.
    child.once('close', (status, signal) => {
      if (finished) return
      if (signalError) {
        try {
          process.kill(-child.pid, 0)
        } catch (error) {
          if (error.code === 'ESRCH') signalError = undefined
        }
      }
      finish(status, signal, signalError)
    })
  })
}
