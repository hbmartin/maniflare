import { Answer } from 'common/answer'
import { Contract, getMainBinaryMCAnswer, isBinaryMulti } from 'common/contract'

const CHOICE_ANSWER_COLORS = [
  '#356BC5', // cobalt
  '#B86115', // amber
  '#C34174', // berry
  '#078477', // teal
  '#8654D0', // violet
  '#F23542', // blood red
  '#FF8C00', // orange
  '#44BB99', // forest
  '#FFD700', // gold
  '#77AADD', // navy
  '#F76B40', // orange-red
  '#C195F0', // Grimace shake purple
  '#0C7AE1', // octarine??
  '#E3E369', // yellow
  '#3F9FFF',
  '#2ECC71',
  '#F1C40F', // dehydrated yellow
  '#E04AC0',
  '#CCB374', // drab tan
  '#96E047',
  '#FFA500',
  '#F0C0DE',
  '#FF69B4',
  '#F9C74F',
  '#F93028',
  '#F49F1C',
  '#DEADFE',
  '#EFD1CC',
  '#5EE7B7',
  '#F96969',
  '#A3DE83',
  '#FFD166',
  '#BAEBE4',
  '#FF85A1',
  '#45EDEA',
  '#FFBF69',
  '#AED0D6',
  '#FFA69E',
  '#DBD56E',
]

const CHOICE_OTHER_COLOR = '#C2C3DB'

export const nthColor = (index: number) => CHOICE_ANSWER_COLORS[index % CHOICE_ANSWER_COLORS.length]

export function getAnswerColor(answer: Answer | undefined) {
  if (!answer) return CHOICE_OTHER_COLOR

  const index = answer.index

  if (answer.text === 'Democratic Party') return '#adc4e3'
  if (answer.text === 'Republican Party') return '#ecbab5'

  return answer.isOther ? CHOICE_OTHER_COLOR : (answer.color ?? nthColor(index))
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
