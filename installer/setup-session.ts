import { DurableObject } from 'cloudflare:workers'

import { randomToken, type OAuthToken, type Zone } from './cloudflare'

const sessionDuration = 30 * 60 * 1000
const key = 'setup'

type Pending = {
  state: string
  verifier: string
  expiresAt: number
}

/** A domain chosen for sending, and how its last check failed, if it did. */
export type SenderSelection = { id: string; zone: Zone; failure?: 403 | 502 }

type Setup =
  | { stage: 'authorizing'; pending: Pending; expiresAt: number }
  | { stage: 'exchanging'; expiresAt: number }
  | {
      stage: 'authorized'
      token: string
      selection?: SenderSelection
      expiresAt: number
    }
  | { stage: 'ready'; zone: Zone; expiresAt: number }

export class SetupSession extends DurableObject<InstallerEnv> {
  async begin() {
    const expiresAt = Date.now() + sessionDuration
    const pending = { state: randomToken(), verifier: randomToken(), expiresAt }
    await this.ctx.storage.put<Setup>(key, {
      stage: 'authorizing',
      pending,
      expiresAt,
    })
    await this.ctx.storage.setAlarm(expiresAt)
    return pending
  }

  async claim(state: string) {
    return this.ctx.storage.transaction(async (txn) => {
      const setup = await txn.get<Setup>(key)
      if (
        setup?.stage !== 'authorizing' ||
        setup.expiresAt <= Date.now() ||
        state !== setup.pending.state
      ) {
        return null
      }
      await txn.put<Setup>(key, {
        stage: 'exchanging',
        expiresAt: setup.expiresAt,
      })
      return setup.pending
    })
  }

  async authorize(token: OAuthToken) {
    const setup = await this.current()
    if (setup?.stage !== 'exchanging') return
    const expiresAt = Math.min(setup.expiresAt, token.expiresAt)
    await this.ctx.storage.put<Setup>(key, {
      stage: 'authorized',
      token: token.accessToken,
      expiresAt,
    })
    await this.ctx.storage.setAlarm(expiresAt)
  }

  async current() {
    const setup = await this.ctx.storage.get<Setup>(key)
    return setup && setup.expiresAt > Date.now() ? setup : null
  }

  async select(zone: Zone) {
    return this.ctx.storage.transaction(async (txn) => {
      const setup = await txn.get<Setup>(key)
      if (
        setup?.stage !== 'authorized' ||
        setup.expiresAt <= Date.now() ||
        setup.selection
      ) {
        return null
      }
      const selection = { id: randomToken(), zone }
      await txn.put<Setup>(key, { ...setup, selection })
      return selection
    })
  }

  async deselect(selectionId: string) {
    await this.ctx.storage.transaction(async (txn) => {
      const setup = await txn.get<Setup>(key)
      if (!isCurrentSelection(setup, selectionId)) return
      await txn.put<Setup>(key, { ...setup, selection: undefined })
    })
  }

  /** Keeps the last check's failure, so a reload still shows it. */
  async recordCheck(
    selectionId: string,
    failure?: 403 | 502
  ): Promise<'current' | 'stale' | 'expired'> {
    return this.ctx.storage.transaction(async (txn) => {
      const setup = await txn.get<Setup>(key)
      if (!isCurrentSelection(setup, selectionId)) {
        return !setup || setup.expiresAt <= Date.now() ? 'expired' : 'stale'
      }
      if (setup.selection.failure !== failure) {
        await txn.put<Setup>(key, {
          ...setup,
          selection: { ...setup.selection, failure },
        })
      }
      return 'current'
    })
  }

  async complete(selectionId: string) {
    await this.ctx.storage.transaction(async (txn) => {
      const setup = await txn.get<Setup>(key)
      if (!isCurrentSelection(setup, selectionId)) return
      // Keep the verified zone and discard the OAuth token for handoff.
      await txn.put<Setup>(key, {
        stage: 'ready',
        zone: setup.selection.zone,
        expiresAt: setup.expiresAt,
      })
    })
  }

  async alarm() {
    await this.ctx.storage.deleteAll()
  }
}

function isCurrentSelection(
  setup: Setup | undefined,
  selectionId: string
): setup is Extract<Setup, { stage: 'authorized' }> & {
  selection: SenderSelection
} {
  return (
    setup?.stage === 'authorized' &&
    setup.expiresAt > Date.now() &&
    setup.selection?.id === selectionId
  )
}
