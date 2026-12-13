import type * as ContractModule from 'common/contract'

// common/contract's liquidity switches, as values a test can change. A
// module's exports can't be assigned to, so a test that runs a case both ways
// mocks the module with these:
//
//   const flags = vi.hoisted(() => ({}) as ContractFlags)
//   vi.mock('common/contract', async (importOriginal) =>
//     (await import('shared/test/contract-flags')).settableFlags(
//       await importOriginal(),
//       flags
//     )
//   )
//
// `flags` starts at the committed values; set its properties to switch them.
export type ContractFlags = {
  INDEPENDENT_LIQUIDITY_EARMARK_ENABLED: boolean
  LINKED_MULTI_POOL_WITHDRAWAL_ENABLED: boolean
  LP_UNITS_ENABLED: boolean
}

export function settableFlags(
  actual: typeof ContractModule,
  flags: ContractFlags
) {
  flags.INDEPENDENT_LIQUIDITY_EARMARK_ENABLED =
    actual.INDEPENDENT_LIQUIDITY_EARMARK_ENABLED
  flags.LINKED_MULTI_POOL_WITHDRAWAL_ENABLED =
    actual.LINKED_MULTI_POOL_WITHDRAWAL_ENABLED
  flags.LP_UNITS_ENABLED = actual.LP_UNITS_ENABLED
  return {
    ...actual,
    get INDEPENDENT_LIQUIDITY_EARMARK_ENABLED() {
      return flags.INDEPENDENT_LIQUIDITY_EARMARK_ENABLED
    },
    get LINKED_MULTI_POOL_WITHDRAWAL_ENABLED() {
      return flags.LINKED_MULTI_POOL_WITHDRAWAL_ENABLED
    },
    get LP_UNITS_ENABLED() {
      return flags.LP_UNITS_ENABLED
    },
    // Its default is the switch as common/contract reads it, which a mock
    // can't change.
    marketUsesLpUnits: (
      contract,
      liquidities,
      lpUnitsEnabled = flags.LP_UNITS_ENABLED
    ) => actual.marketUsesLpUnits(contract, liquidities, lpUnitsEnabled),
    // The committed values' types are literals (`true`); these switch.
  } as typeof ContractModule
}
