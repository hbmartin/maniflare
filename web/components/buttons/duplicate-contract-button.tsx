import { AnchorHTMLAttributes, MouseEvent } from 'react'

import { getCopiedAnswerProbs } from 'common/answer-probs'
import { Contract, isMultiCpmm } from 'common/contract'
import { getMappedValue } from 'common/pseudo-numeric'

import { NewQuestionParams } from 'web/components/new-contract/contract-types'

import { getPrecision } from 'common/src/number'
import { randomString } from 'common/util/random'

/**
 * A link to /create, filled in from `contract`. Its href is the same on the
 * server and in the browser; following it (click, middle-click, or the menu
 * that opens or copies it) stamps a fresh `rand` first, which is what makes
 * /create take the copy over its saved draft, every time.
 */
export function DuplicateLink(
  props: {
    contract: Contract
    // Whether contract.answers holds every answer (see duplicateContractHref)
    hasAllAnswers: boolean
  } & Omit<AnchorHTMLAttributes<HTMLAnchorElement>, 'href'>
) {
  const { contract, hasAllAnswers, onClick, children, ...rest } = props
  return (
    <a {...rest} {...duplicateLinkProps(contract, hasAllAnswers, onClick)}>
      {children}
    </a>
  )
}

/** DuplicateLink's href and handlers, for a link drawn elsewhere (a menu's). */
export function duplicateLinkProps(
  contract: Contract,
  hasAllAnswers: boolean,
  onClick?: (e: MouseEvent<HTMLAnchorElement>) => void
) {
  const stamp = (e: MouseEvent<HTMLAnchorElement>) => {
    e.currentTarget.href = duplicateContractHref(contract, hasAllAnswers, randomString(6))
  }
  return {
    href: duplicateContractHref(contract, hasAllAnswers),
    onClick: (e: MouseEvent<HTMLAnchorElement>) => {
      stamp(e)
      onClick?.(e)
    },
    onAuxClick: stamp,
    onContextMenu: stamp,
  }
}

// Pass along the Uri to create a new contract. The page of a big multiple
// choice market holds only its top answers until the live contract loads, so
// the copy carries the answers, and their odds, only once hasAllAnswers: a
// subset would open as the whole market, at odds inflated to fill 100%.
//
// `rand` makes /create apply the copy. Rendered, it is the market's ID, the
// same on the server and in the browser; DuplicateLink stamps a fresh one as
// the link is followed.
export function duplicateContractHref(
  contract: Contract,
  hasAllAnswers: boolean,
  rand: string = contract.id
) {
  const descriptionString = JSON.stringify(contract.description ?? '')
  // Don't set a closeTime that's in the past
  const closeTime = (contract?.closeTime ?? 0) <= Date.now() ? 0 : contract.closeTime
  const params = {
    q: contract.question,
    closeTime,
    outcomeType: contract.outcomeType,
    visibility: contract.visibility,
  } as NewQuestionParams

  // Not sure what description length is the true cutoff, but this seems to work
  if (descriptionString.length < 10000) {
    params.description = descriptionString
  } else {
    params.description = JSON.stringify({
      type: 'paragraph',
      content: [
        {
          type: 'text',
          text: `This market's description is too long to duplicate.`,
        },
      ],
    })
  }

  if (contract.outcomeType === 'PSEUDO_NUMERIC') {
    params.min = contract.min
    params.max = contract.max
    if (contract.isLogScale) {
      // Conditional, because `?isLogScale=false` evaluates to `true`
      params.isLogScale = true
    }
    params.initValue = getMappedValue(contract, contract.initialProbability)
  }
  if (contract.outcomeType === 'NUMBER') {
    params.min = contract.min
    params.max = contract.max
    params.precision = getPrecision(contract.min, contract.max, contract.answers.length)
  }

  if (
    hasAllAnswers &&
    (contract.outcomeType === 'MULTIPLE_CHOICE' ||
      contract.outcomeType === 'MULTI_NUMERIC' ||
      contract.outcomeType === 'DATE')
  ) {
    params.answers = contract.answers.filter((a) => !a.isOther).map((a) => a.text)
  }
  if (contract.outcomeType === 'POLL') {
    params.answers = contract.options.map((o) => o.text)
  }
  if (
    hasAllAnswers &&
    (contract.outcomeType === 'MULTI_NUMERIC' || contract.outcomeType === 'DATE')
  ) {
    params.midpoints = contract.answers.map((a) => a.midpoint!)
  }
  if (contract.outcomeType === 'MULTI_NUMERIC') {
    params.unit = contract.unit
  }

  if (isMultiCpmm(contract)) {
    params.addAnswersMode = contract.addAnswersMode
    params.shouldAnswersSumToOne = contract.shouldAnswersSumToOne
    // cpmm-multi-2: carry the answers' CURRENT probabilities as the duplicate's
    // starting probabilities (a duplicate should start where the original stands,
    // not reset to uniform), where getCopiedAnswerProbs finds that safe
    params.answerProbs = getCopiedAnswerProbs(contract, hasAllAnswers)
  }

  if (contract.groupSlugs && contract.groupSlugs.length > 0) {
    params.groupSlugs = contract.groupSlugs
  }

  params.rand = rand

  return `/create?params=` + encodeURIComponent(JSON.stringify(params))
}
