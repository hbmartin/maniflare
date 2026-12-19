import { sortBy } from 'lodash'

import { Answer } from 'common/answer'
import { Contract, getMainBinaryMCAnswer, isBinaryMulti } from 'common/contract'

// One palette for every answer's dot, bar and line, in this order. Each colour
// reaches 3:1 on both canvases of both themes, so one hex serves light and
// dark, and neighbours stay apart under deuteranopia and protanopia
// (answer-colors.test.ts checks both). No purple, and no red: red means an
// error, and rose means No.
const ANSWER_COLORS = [
  '#2074b0', // blue
  '#e65e29', // orange
  '#00968f', // teal
  '#a75c1f', // brown
  '#5784f2', // cornflower
  '#859026', // olive
  '#e0438f', // pink
  '#208040', // green
]

// Other is grey, and so is anything without a place in the list.
export const ANSWER_GREY = '#7b8494'

const PALETTE_SIZE = ANSWER_COLORS.length

/** The palette, round and round: the ninth answer is blue again. */
export const nthColor = (index: number) =>
  Number.isInteger(index)
    ? ANSWER_COLORS[((index % PALETTE_SIZE) + PALETTE_SIZE) % PALETTE_SIZE]
    : ANSWER_GREY

/**
 * An answer's colour comes from its place in the palette. A colour a creator
 * stored on the answer (answer.color) is not used: it may be unreadable on one
 * of the themes or collide with a neighbour for colour-blind Members.
 */
export function getAnswerColor(answer: Pick<Answer, 'index' | 'isOther'> | undefined) {
  if (!answer || answer.isOther) return ANSWER_GREY
  return nthColor(answer.index)
}

/**
 * Of answers drawn together, those whose colour an earlier answer (in list
 * order) already has. The palette repeats past eight answers, so a chart
 * draws these lines, and their legend swatches, dashed.
 */
export function getDashedAnswerIds(answers: Pick<Answer, 'id' | 'index' | 'isOther'>[]) {
  const seen = new Set<string>()
  const dashed = new Set<string>()
  for (const answer of sortBy(answers, (a) => a.index)) {
    const color = getAnswerColor(answer as Answer)
    if (seen.has(color)) dashed.add(answer.id)
    seen.add(color)
  }
  return dashed
}

// The dash a repeated colour's line is drawn with, in CSS pixels.
export const REPEAT_DASH = '6 4'

export const getPseudonym = (contract: Contract) => {
  if (!isBinaryMulti(contract) || !('answers' in contract)) return undefined
  const mainBinaryMCAnswer = getMainBinaryMCAnswer(contract)
  const otherBinaryMCAnswer = contract.answers.find((a) => a.id !== mainBinaryMCAnswer?.id)

  return {
    YES: {
      pseudonymName: mainBinaryMCAnswer?.text ?? '',
      pseudonymColor: getAnswerColor(mainBinaryMCAnswer),
    },
    NO: {
      pseudonymName: otherBinaryMCAnswer?.text ?? '',
      pseudonymColor: getAnswerColor(otherBinaryMCAnswer),
    },
  }
}
