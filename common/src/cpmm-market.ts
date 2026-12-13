import type { Contract, MultiContract } from './contract'

export const MAX_CPMM_PROB = 0.99
export const MIN_CPMM_PROB = 0.01

// True for any multi-answer CPMM market, v1 or v2. The mechanism is the AMM engine and is
// orthogonal to outcomeType, so this covers MULTIPLE_CHOICE / NUMBER / MULTI_NUMERIC / DATE
// alike (they are all cpmm-multi markets). Type guard → MultiContract.
export const isMultiCpmm = (contract: Contract): contract is MultiContract =>
  contract.mechanism === 'cpmm-multi-1' || contract.mechanism === 'cpmm-multi-2'
