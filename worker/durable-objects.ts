import { DurableObject } from 'cloudflare:workers'

import type { Env } from 'shared/runtime/env'

// Declared from the first deploy so their storage class (SQLite) is fixed by
// migration v1. The shells stay here; their logic lives in backend/shared.

/** Serializes every mana-moving command. Phase 3 of the port fills it in. */
export class WriteCoordinator extends DurableObject<Env> {}

/** Holds the realtime websockets. Phase 4 of the port fills it in. */
export class Realtime extends DurableObject<Env> {}
