import { spawn } from 'node:child_process'

const SHUTDOWN_TIMEOUT_MS = 2000

export function runBundleProcess(
  command,
  args,
  { timeoutMs, maxOutputBytes, onAbort }
) {
  return new Promise((resolve) => {
    const child = spawn(command, args, {
      detached: true,
      stdio: ['ignore', 'pipe', 'pipe'],
    })
    const stdout = []
    const stderr = []
    let capturedBytes = 0
    let abortReason
    let spawnError
    let signalError
    let shutdownTimer
    let finished = false

    const finish = (status, signal, cleanupError) => {
      if (finished) return
      finished = true
      clearTimeout(deadline)
      clearTimeout(shutdownTimer)
      process.off('SIGINT', interrupt)
      process.off('SIGTERM', terminate)
      resolve({
        status,
        signal,
        error: spawnError,
        abortReason,
        cleanupError,
        stdout: Buffer.concat(stdout).toString('utf8'),
        stderr: Buffer.concat(stderr).toString('utf8'),
      })
    }

    const unableToConfirmShutdown = (error) => {
      child.stdout.destroy()
      child.stderr.destroy()
      child.unref()
      finish(null, null, error)
    }

    const abort = (reason) => {
      if (abortReason) return
      abortReason = reason
      clearTimeout(deadline)
      onAbort?.(reason)
      if (child.pid) {
        try {
          process.kill(-child.pid, 'SIGKILL')
        } catch (error) {
          // The group may have exited just before we tried to signal it.
          if (error.code !== 'ESRCH') signalError = error
        }
      }
      shutdownTimer = setTimeout(() => {
        unableToConfirmShutdown(
          signalError ??
            new Error(
              'The launcher did not exit or its output pipes did not close.'
            )
        )
      }, SHUTDOWN_TIMEOUT_MS)
    }

    const capture = (chunks) => (chunk) => {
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

    const interrupt = () => abort('SIGINT')
    const terminate = () => abort('SIGTERM')
    const deadline = setTimeout(() => abort('timeout'), timeoutMs)
    process.on('SIGINT', interrupt)
    process.on('SIGTERM', terminate)
    child.stdout.on('data', capture(stdout))
    child.stderr.on('data', capture(stderr))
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
