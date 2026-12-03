import { DurableObject } from 'cloudflare:workers'

import {
  createRunner,
  execCommand,
  runCommand,
  type Command,
} from 'shared/coordinator/commands'
import { runWithContext, type RuntimeContext } from 'shared/runtime/context'
import type { Env } from 'shared/runtime/env'

// Declared from the first deploy so their storage class (SQLite) is fixed by
// migration v1. The classes stay here; their logic lives in backend/shared.

// The commands are the API's mana-moving code, loaded on the first command.
let commands: Promise<unknown> | undefined
const loadCommands = () => (commands ??= import('api/coordinator'))

/**
 * Serializes every mana-moving command (ADR 0002). One instance, named
 * 'global', runs them one at a time.
 */
export class WriteCoordinator extends DurableObject<Env> {
  private readonly runner = createRunner()
  private readonly context: RuntimeContext = {
    env: this.env,
    waitUntil: (promise) => this.ctx.waitUntil(promise),
    coordinator: (command) => runCommand(this.runner, command as Command),
  }

  async exec(command: Command) {
    await loadCommands()
    return runWithContext(this.context, () =>
      execCommand(this.runner, command)
    )
  }
}

/** Holds the realtime websockets. Phase 4 of the port fills it in. */
export class Realtime extends DurableObject<Env> {}
