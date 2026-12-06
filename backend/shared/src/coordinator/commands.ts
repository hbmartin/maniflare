import type { DurableObjectNamespace } from '@cloudflare/workers-types'

import { APIError, type ErrorCode } from 'common/api/utils'
import { log } from 'shared/monitoring/log'
import {
  runWithContext,
  tryGetContext,
  type CommandScope,
  type RuntimeContext,
} from 'shared/runtime/context'
import { createSupabaseDirectClient } from 'shared/supabase/init'
import { Mutex } from './mutex'

// The write coordinator: every command that moves mana runs one at a time, in
// the WriteCoordinator Durable Object, so each reads state no other command
// is changing and commits its writes in one atomic batch. See ADR 0002.
//
// A command is a named function over plain (structured-cloneable) data,
// registered with `command()`. Calling it from anywhere runs it in the
// coordinator; a call from inside a command runs at once, within it.

export type Command = {
  name: string
  args: unknown
  uid?: string
  /** The origin of the request it came from, for absolute links. */
  origin?: string
}

/** A command's outcome, as data: errors don't keep their type across RPC. */
export type CommandResult =
  | { ok: true; value: unknown }
  | { ok: false; code: ErrorCode; message: string; details?: unknown }

/** The coordinator Durable Object's RPC interface. */
export type CoordinatorStub = { exec(command: Command): Promise<CommandResult> }

type Run = (args: any) => Promise<unknown>
const registry = new Map<string, Run>()

/** Longest a command waits for the ones ahead of it. */
const WAIT_MS = 10_000

/**
 * Registers a command and returns its caller. `uid` names the User it acts
 * for: the coordinator refuses the command if they were Deactivated.
 */
export function command<A, R>(
  name: string,
  run: (args: A) => Promise<R>
): (args: A, opts?: { uid?: string }) => Promise<R> {
  if (registry.has(name)) throw new Error(`Command ${name} is defined twice`)
  registry.set(name, run)
  return (args, opts) =>
    coordinate<R>({
      name,
      args,
      uid: opts?.uid,
      origin: tryGetContext()?.origin,
    })
}

export const hasCommand = (name: string) => registry.has(name)

async function coordinate<R>(cmd: Command): Promise<R> {
  const context = tryGetContext()
  const run = registry.get(cmd.name)
  if (!run) throw new Error(`Unknown command ${cmd.name}`)
  // Already inside a command: run as part of it.
  if (context?.command?.holdsLock()) return (await run(cmd.args)) as R
  // In the coordinator, after a command: queue behind the others.
  if (context?.coordinator) return (await context.coordinator(cmd)) as R

  const namespace = context?.env.COORDINATOR as
    | DurableObjectNamespace
    | undefined
  if (!namespace) return (await runCommand(local, cmd)) as R

  const stub = namespace.get(
    namespace.idFromName('global')
  ) as unknown as CoordinatorStub
  const result = await stub.exec(cmd)
  if (result.ok) return result.value as R
  throw new APIError(result.code, result.message, result.details)
}

/** A coordinator's lock. One lives in the Durable Object. */
export type Runner = { mutex: Mutex }

/** Where commands run without a coordinator binding, as in unit tests. */
const local: Runner = { mutex: new Mutex() }

export const createRunner = (): Runner => ({ mutex: new Mutex() })

/**
 * Runs a command once every command ahead of it is done: checks its User is
 * still active, runs it, then starts the work it left for afterwards.
 */
export async function runCommand(runner: Runner, cmd: Command) {
  const run = registry.get(cmd.name)
  if (!run) throw new Error(`Unknown command ${cmd.name}`)
  const caller = tryGetContext()
  const context: RuntimeContext | undefined = caller && {
    ...caller,
    origin: cmd.origin ?? caller.origin,
  }
  let held = false
  const scope: CommandScope = { holdsLock: () => held, after: [] }
  const body = async () => {
    if (cmd.uid) await assertActive(cmd.uid)
    return await run(cmd.args)
  }
  const value = await runner.mutex.run(
    async () => {
      held = true
      try {
        return context
          ? await runWithContext({ ...context, command: scope }, body)
          : await body()
      } finally {
        held = false
      }
    },
    {
      timeoutMs: WAIT_MS,
      onTimeout: () =>
        new APIError(503, 'Too many trades at once. Try again in a moment.'),
    }
  )
  // Its writes are committed: start the work it left for afterwards.
  const outside: RuntimeContext | undefined = context && {
    ...context,
    command: undefined,
  }
  for (const fn of scope.after) {
    const started = outside ? runWithContext(outside, fn) : fn()
    const logged = started.catch((error) =>
      log.error('work after a command failed', { command: cmd.name, error })
    )
    outside?.waitUntil(logged)
  }
  return value
}

/** The coordinator's entry point: a command's outcome as data. */
export async function execCommand(
  runner: Runner,
  cmd: Command
): Promise<CommandResult> {
  try {
    return { ok: true, value: await runCommand(runner, cmd) }
  } catch (error) {
    if (error instanceof APIError)
      return {
        ok: false,
        code: error.code,
        message: error.message,
        details: error.details,
      }
    log.error('command failed', { command: cmd.name, error })
    return { ok: false, code: 500, message: 'Something went wrong.' }
  }
}

/**
 * Runs `fn` once the current command has finished and let go of the lock,
 * as for notifications. Outside a command, or in work that runs after one
 * (whose list of such work has already run), it starts now.
 */
export function afterCommand(fn: () => Promise<unknown>) {
  const context = tryGetContext()
  if (context?.command?.holdsLock()) return void context.command.after.push(fn)
  const started = fn().catch((error) =>
    log.error('background work failed', { error })
  )
  context?.waitUntil(started)
}

async function assertActive(uid: string) {
  const user = await createSupabaseDirectClient().oneOrNone<{
    deactivated_time: number | null
  }>(`select deactivated_time from users where id = $1`, [uid])
  if (!user) throw new APIError(404, 'User not found.')
  if (user.deactivated_time !== null)
    throw new APIError(403, 'Your account is deactivated.')
}
