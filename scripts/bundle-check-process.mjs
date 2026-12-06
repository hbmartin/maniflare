import { spawn } from 'node:child_process'
import { StringDecoder } from 'node:string_decoder'

// The launcher has its own process group. These signals start a graceful
// shutdown. A Node 'exit' event during the run sends SIGKILL to the group.
export const INTERRUPT_SIGNALS = ['SIGHUP', 'SIGINT', 'SIGQUIT', 'SIGTERM']

const GROUP_POLL_MS = 50
const SHUTDOWN_TIMEOUT_MS = 2000

// write() holds back a character the output limit cut in two; end() is never
// called, so it is dropped instead of becoming U+FFFD.
const decode = (chunks) =>
  new StringDecoder('utf8').write(Buffer.concat(chunks))

const launchFailure = (error) => ({
  started: false,
  status: null,
  signal: null,
  error,
  stdout: '',
  stderr: '',
})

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
      resolve(launchFailure(error))
      return
    }

    const groupId = child.pid
    if (!groupId) {
      // A failed spawn emits 'error'. Starting signal watchers can itself
      // abort Node if spawn failed because no file descriptors were available.
      child.once('error', (error) => resolve(launchFailure(error)))
      return
    }

    const stdout = []
    const stderr = []
    let abortReason
    let spawnError
    let signalError
    let closeResult
    let groupExited = false
    let finished = false
    let groupPoll
    let killTimer
    let shutdownTimer

    const signalGroup = (signal) => {
      if (groupExited) return
      try {
        process.kill(-groupId, signal)
      } catch (error) {
        if (error.code === 'ESRCH') {
          groupExited = true
          clearInterval(groupPoll)
        } else {
          signalError = error
        }
      }
    }
    const killOnExit = () => signalGroup('SIGKILL')
    const interrupts = INTERRUPT_SIGNALS.map((signal) => [
      signal,
      () => abort(signal),
    ])

    const finish = ({ status = null, signal = null } = {}, cleanupError) => {
      if (finished) return
      finished = true
      clearTimeout(deadline)
      clearInterval(groupPoll)
      clearTimeout(killTimer)
      clearTimeout(shutdownTimer)
      for (const [signal, listener] of interrupts) process.off(signal, listener)
      process.off('exit', killOnExit)
      resolve({
        started: true,
        status,
        signal,
        error: spawnError,
        abortReason,
        cleanupError,
        stdout: decode(stdout),
        stderr: decode(stderr),
      })
    }

    const checkShutdown = () => {
      signalGroup(0)
      if (closeResult && groupExited) finish(closeResult)
    }

    const forceStop = () => {
      signalGroup('SIGKILL')
      if (closeResult && groupExited) {
        finish(closeResult)
        return
      }
      shutdownTimer = setTimeout(() => {
        child.stdout?.destroy()
        child.stderr?.destroy()
        child.unref()
        finish(
          closeResult,
          signalError ??
            new Error(
              groupExited
                ? 'The launcher did not exit or its output pipes did not close.'
                : 'The process group is still present.'
            )
        )
      }, SHUTDOWN_TIMEOUT_MS)
    }

    const abort = (reason) => {
      // pnpm can forward the terminal's signal to this process again.
      if (abortReason) return
      abortReason = reason
      clearTimeout(deadline)
      // Wrangler's launcher forwards SIGTERM to the CLI. Sending it to the
      // group as well can interrupt the CLI while it is cleaning up.
      if (child.exitCode === null && child.signalCode === null) {
        try {
          process.kill(groupId, 'SIGTERM')
        } catch (error) {
          if (error.code !== 'ESRCH') signalError = error
        }
      }
      killTimer = setTimeout(forceStop, graceMs)
      groupPoll = setInterval(checkShutdown, GROUP_POLL_MS)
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

    child.on('error', (error) => {
      spawnError = error
    })
    child.once('close', (status, signal) => {
      if (finished) return
      closeResult = { status, signal }
      // Descendants with independent stdio can outlive the launcher and pipes.
      if (abortReason) checkShutdown()
      else finish(closeResult)
    })
    child.stdout?.on('data', capture(stdout))
    child.stderr?.on('data', capture(stderr))

    const deadline = setTimeout(() => abort('timeout'), timeoutMs)
    for (const [signal, listener] of interrupts) process.on(signal, listener)
    process.on('exit', killOnExit)
  })
}
