import { DurableObject } from 'cloudflare:workers'

import { randomToken, type OAuthToken, type Zone } from './cloudflare'

const sessionDuration = 30 * 60 * 1000
const key = 'setup'

type Pending = {
  state: string
  verifier: string
  expiresAt: number
}
type Setup =
  | { stage: 'authorizing'; pending: Pending; expiresAt: number }
  | { stage: 'exchanging'; expiresAt: number }
  | { stage: 'authorized'; token: string; zone?: Zone; expiresAt: number }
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
      if (setup?.stage !== 'authorized' || setup.expiresAt <= Date.now()) {
        return false
      }
      if (setup.zone) return setup.zone.id === zone.id
      await txn.put<Setup>(key, { ...setup, zone })
      return true
    })
  }

  /** Clears the selected zone, so another can be chosen. */
  async deselect(zoneId: string) {
    await this.ctx.storage.transaction(async (txn) => {
      const setup = await txn.get<Setup>(key)
      if (setup?.stage !== 'authorized' || setup.zone?.id !== zoneId) return
      await txn.put<Setup>(key, { ...setup, zone: undefined })
    })
  }

  async complete() {
    const setup = await this.current()
    if (setup?.stage !== 'authorized' || !setup.zone) return
    // The handoff needs the selected zone, but no longer needs OAuth access.
    await this.ctx.storage.put<Setup>(key, {
      stage: 'ready',
      zone: setup.zone,
      expiresAt: setup.expiresAt,
    })
  }

  async alarm() {
    await this.ctx.storage.deleteAll()
  }
}
