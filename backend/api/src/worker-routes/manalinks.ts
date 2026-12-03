import { getManalink, getMyManalinks } from '../manalink-details'
import type { Handlers } from './types'

// Manalinks: reading them. Creating and claiming one moves mana, which is
// Phase 3's write coordinator.
export const manalinksHandlers: Handlers = {
  'get-manalink': getManalink,
  'get-my-manalinks': getMyManalinks,
}
