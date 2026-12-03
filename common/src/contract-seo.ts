import { Contract } from './contract'
import { getFormattedMappedValue } from './pseudo-numeric'
import { getDisplayProbability } from './calculate'
import { richTextToString } from './util/parse'
import { formatPercent } from './util/format'

// Included in every market's meta description so link previews make clear
// this is a play-money game, not gambling.
export const PLAY_MONEY_BLURB = 'Free to play with play money.'

export function getSeoDescription(contract: Contract) {
  const { description: desc, resolution } = contract

  const stringDesc = typeof desc === 'string' ? desc : richTextToString(desc)

  const prefix = resolution
    ? `Resolved ${getResolvedValue(contract) || resolution}. `
    : contract.outcomeType === 'BINARY'
    ? `${formatPercent(getDisplayProbability(contract))} chance. `
    : contract.outcomeType === 'PSEUDO_NUMERIC'
    ? `${getFormattedMappedValue(
        contract,
        getDisplayProbability(contract)
      )} expected. `
    : ''

  return (prefix + PLAY_MONEY_BLURB + ' ' + stringDesc).trim()
}

function getResolvedValue(contract: Contract) {
  if (contract.resolution === 'MKT') {
    if (
      contract.outcomeType === 'BINARY' &&
      contract.resolutionProbability != undefined
    ) {
      return formatPercent(contract.resolutionProbability)
    }
    if (
      contract.outcomeType === 'PSEUDO_NUMERIC' &&
      contract.resolutionValue != undefined
    ) {
      return contract.resolutionValue
    }
  }
  return null
}
