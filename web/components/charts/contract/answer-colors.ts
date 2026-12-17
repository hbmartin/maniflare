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

// Answers past the eighth, and Other, are grey.
const ANSWER_GREY = '#7b8494'

export const nthColor = (index: number) => ANSWER_COLORS[index] ?? ANSWER_GREY

/**
 * An answer's colour comes from its place in the palette. A colour a creator
 * stored on the answer (answer.color) is not used: it may be unreadable on one
 * of the themes or collide with a neighbour for colour-blind Members.
 */
export function getAnswerColor(answer: Answer | undefined) {
  if (!answer || answer.isOther) return ANSWER_GREY
  return nthColor(answer.index)
}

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
