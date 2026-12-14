import type { ValidationErrors } from 'web/lib/validation/contract-validation'

const fieldSelectors: Record<string, string> = {
  question: '#market-preview-title-input',
  range: '#range-start',
  answers: '#answer-input-0, #generate-ranges',
  answerProbs: '#probability-fields input, #set-probs',
  maxSelections: '#max-selections',
  closeDate: '#market-deadline',
  description: '#rule-editor .ProseMirror',
  balance: '#market-funding, #market-audience',
}

export function scrollToFirstError(errors: ValidationErrors) {
  // Wait for React to associate inline messages with the controls.
  requestAnimationFrame(() => {
    const selector = Object.keys(errors)
      .map((key) => fieldSelectors[key])
      .filter(Boolean)
      .join(', ')
    if (!selector) return
    const first = document.querySelector<HTMLElement>(selector)
    first?.focus({ preventScroll: true })
    first?.scrollIntoView({ block: 'center' })
  })
}
