import { spawn } from 'node:child_process'
import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { StringDecoder } from 'node:string_decoder'

// The launcher has its own process group. These signals start a graceful
// shutdown, which a repeat doesn't cut short: it takes at most graceMs plus
// SHUTDOWN_TIMEOUT_MS. A Node 'exit' event during the run sends SIGKILL to the
// group. SIGKILL to this process can't be caught and leaves the group running.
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

// Whether every process in the group has exited and only waits to be reaped,
// read from Linux's /proc. kill() still finds such zombies, and where PID 1
// doesn't reap orphans (a container started with `tail -f /dev/null`, say)
// they never leave.
export function groupHasOnlyZombies(groupId, procDir = '/proc') {
  let entries
  try {
    entries = readdirSync(procDir)
  } catch {
    return false
  }
  for (const pid of entries) {
    if (!/^\d+$/.test(pid)) continue
    let stat
    try {
      stat = readFileSync(join(procDir, pid, 'stat'), 'utf8')
    } catch (error) {
      // Reaped since readdir listed it.
      if (error.code === 'ENOENT' || error.code === 'ESRCH') continue
      return false
    }
    // The command name can hold spaces and parentheses; the fields after it
    // can't.
    const [state, , group] = stat.slice(stat.lastIndexOf(')') + 2).split(' ')
    if (Number(group) === groupId && state !== 'Z' && state !== 'X')
      return false
  }
  return true
}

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
    let groupTerminated = false
    let stopping = false
    let finished = false
    let groupPoll
    let killTimer
    let shutdownTimer

    const markGroupExited = () => {
      groupExited = true
      clearInterval(groupPoll)
    }
    // Whether the group received the signal. signalError holds only the
    // latest failure, so one that passed isn't blamed for a later one.
    const signalGroup = (signal) => {
      if (groupExited) return false
      try {
        process.kill(-groupId, signal)
        signalError = undefined
        return true
      } catch (error) {
        if (error.code === 'ESRCH') {
          signalError = undefined
          markGroupExited()
        } else {
          signalError = error
        }
        return false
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

    // The run is over once the launcher has exited, its pipes have closed and
    // the group is gone.
    const checkShutdown = () => {
      if (!closeResult) return
      if (
        signalGroup(0) &&
        process.platform === 'linux' &&
        groupHasOnlyZombies(groupId)
      )
        markGroupExited()
      if (groupExited) finish(closeResult)
    }

    const forceStop = () => {
      signalGroup('SIGKILL')
      checkShutdown()
      if (finished) return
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

    const launcherRunning = () =>
      child.exitCode === null && child.signalCode === null
    const terminateGroup = () => {
      if (groupTerminated) return
      groupTerminated = true
      signalGroup('SIGTERM')
    }

    const stop = () => {
      if (stopping) return
      stopping = true
      clearTimeout(deadline)
      killTimer = setTimeout(forceStop, graceMs)
      groupPoll = setInterval(checkShutdown, GROUP_POLL_MS)
      // Wrangler's launcher passes SIGTERM on to the CLI. Sending it to the
      // group as well can interrupt the CLI while it is cleaning up, so the
      // rest of the group gets it once the launcher is gone.
      if (launcherRunning()) {
        try {
          process.kill(groupId, 'SIGTERM')
        } catch (error) {
          if (error.code === 'ESRCH') terminateGroup()
          else signalError = error
        }
      } else {
        terminateGroup()
      }
    }

    const abort = (reason) => {
      // pnpm can forward the terminal's signal to this process again, and a
      // second Ctrl-C shouldn't stop Wrangler from cleaning up either.
      if (abortReason) return
      abortReason = reason
      stop()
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
    child.once('exit', () => {
      // Wrangler's launcher exits only after the CLI, so this can't interrupt
      // the CLI's cleanup.
      if (stopping) terminateGroup()
    })
    child.once('close', (status, signal) => {
      if (finished) return
      closeResult = { status, signal }
      checkShutdown()
      // Descendants with independent stdio can outlive the launcher and pipes,
      // even when it exits by itself.
      if (!finished) stop()
    })
    child.stdout?.on('data', capture(stdout))
    child.stderr?.on('data', capture(stderr))

    const deadline = setTimeout(() => abort('timeout'), timeoutMs)
    for (const [signal, listener] of interrupts) process.on(signal, listener)
    process.on('exit', killOnExit)
  })
}
