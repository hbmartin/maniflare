import { type Txn } from './txn'

// Txns go out unauthenticated (/v0/txns, /v0/managrams, get-balance-changes),
// so anything that works as a secret comes off first.

// Older MANALINK descriptions embed the link's slug, which is a bearer secret.
export const PUBLIC_MANALINK_DESCRIPTION = 'Manalink claimed'

export const toPublicTxn = (txn: Txn): Txn => {
  if (txn.category === 'MANALINK') {
    return { ...txn, description: PUBLIC_MANALINK_DESCRIPTION }
  }
  return txn
}
