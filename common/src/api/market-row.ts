import { omit, pick } from 'lodash'

import type { Contract } from '../contract'

const rowFields = [
  'id',
  'slug',
  'creatorName',
  'creatorUsername',
  'creatorAvatarUrl',
  'question',
  'visibility',
  'createdTime',
  'lastUpdatedTime',
  'closeTime',
  'isResolved',
  'resolution',
  'resolutionProbability',
  'uniqueBettorCount',
  'mechanism',
  'outcomeType',
  'answers',
  'pool',
  'p',
  'probChanges',
  'min',
  'max',
  'isLogScale',
  'bountyLeft',
  'groupSlugsRevision',
] as const

type RowFields<T> = T extends Contract
  ? Pick<T, Extract<keyof T, (typeof rowFields)[number]>>
  : never
export type MarketRowData = RowFields<Contract>

export function toMarketRowData(contract: Contract): MarketRowData {
  return pick(contract, rowFields) as MarketRowData
}

export function applyMarketRowData(contract: Contract, row: MarketRowData): Contract {
  // Replace optional fields as well, for example when an updated row loses its close time.
  return { ...omit(contract, rowFields), ...row } as Contract
}
