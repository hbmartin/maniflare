import { claimmanalink } from '../claim-manalink'
import { createManalink } from '../create-manalink'
import { getManalink, getMyManalinks } from '../manalink-details'
import type { Handlers } from './types'

// Manalinks: an Admin's link of mana for anyone to claim. A claim moves mana,
// so it runs in the write coordinator (see ../coordinator.ts).
export const manalinksHandlers: Handlers = {
  manalink: createManalink,
  claimmanalink,
  'get-manalink': getManalink,
  'get-my-manalinks': getMyManalinks,
}
