import { ContractComment } from 'common/comment'

export const roundThreadColor = 'border-ink-100 dark:border-ink-300'

export const commenterAndBettorMatch = (c: ContractComment) =>
  c.bettorUsername === c.userUsername || c.bettorId === c.userId
