import { QUESTION_TEMPLATES, spokenPattern, type QuestionTemplate } from './question-templates'

export function QuestionTemplatePicker(props: {
  selected: QuestionTemplate['id'] | undefined
  onPick: (template: QuestionTemplate) => void
}) {
  const { selected, onPick } = props
  return (
    <div role="group" aria-labelledby="question-templates-label" className="space-y-2">
      <p id="question-templates-label" className="text-ink-700 text-sm font-semibold">
        Start from a template
      </p>
      <div className="flex flex-wrap gap-2">
        {QUESTION_TEMPLATES.map((template) => (
          <button
            key={template.id}
            type="button"
            aria-pressed={template.id === selected}
            aria-label={spokenPattern(template)}
            onClick={() => onPick(template)}
            className="border-ink-300 text-ink-900 hover:border-primary-400 aria-pressed:bg-primary-50 aria-pressed:text-primary-700 aria-pressed:border-primary-500 focus-visible:outline-primary-500 inline-flex min-h-11 items-center rounded-lg border px-3 text-sm font-semibold focus-visible:outline-2 focus-visible:outline-offset-2"
          >
            {template.pattern}
          </button>
        ))}
      </div>
    </div>
  )
}
