import { CheckIcon, XMarkIcon } from '@heroicons/react/20/solid'
import { Contract, MAX_QUESTION_LENGTH } from 'common/contract'
import { ReactNode, useState } from 'react'
import { updateMarket } from 'web/lib/api/api'
import { IconButton } from '../buttons/button'
import { ExpandingInput } from '../widgets/expanding-input'

// The market's question, as its h1. The Manage menu opens the editor.
export const EditableQuestionTitle = (props: {
  contract: Contract
  isEditing: boolean
  setEditing: (editing: boolean) => void
  prefix?: ReactNode
}) => {
  const { contract, isEditing, setEditing, prefix } = props
  return isEditing ? (
    <QuestionEditor contract={contract} setEditing={setEditing} prefix={prefix} />
  ) : (
    <div className="font-display flex items-start gap-3 text-[1.65rem] font-extrabold leading-[1.1] tracking-[-0.03em] wrap-anywhere sm:text-[2.125rem]">
      {/* The market's cover, as on its card. */}
      <span
        aria-hidden
        data-market-cover
        className="bg-highlight-100 dark:bg-highlight-900/40 border-ink-1000 dark:border-ink-300 mt-0.5 grid h-12 w-12 shrink-0 place-items-center overflow-hidden rounded-xl border-2 text-[28px] leading-none sm:h-14 sm:w-14 sm:text-[32px]"
      >
        {contract.coverImageUrl ? (
          // eslint-disable-next-line @next/next/no-img-element -- a small, uploaded cover
          <img alt="" src={contract.coverImageUrl} className="h-full w-full object-cover" />
        ) : (
          (contract.coverEmoji ?? '🎲')
        )}
      </span>
      <span className="min-w-0">
        {prefix && <span className="mr-2 inline-flex align-baseline">{prefix}</span>}
        <h1 className="inline">{contract.question}</h1>
      </span>
    </div>
  )
}

function QuestionEditor(props: {
  contract: Contract
  setEditing: (editing: boolean) => void
  prefix?: ReactNode
}) {
  const { contract, setEditing, prefix } = props
  const [text, setText] = useState(contract.question)

  const onSave = async (newText: string) => {
    setEditing(false)
    await updateMarket({ contractId: contract.id, question: newText })
  }

  return (
    <div className="flex items-center gap-2">
      {prefix}
      <ExpandingInput
        className="grow"
        rows={1}
        maxLength={MAX_QUESTION_LENGTH}
        value={text}
        onChange={(e) => setText(e.target.value || '')}
        // eslint-disable-next-line jsx-a11y/no-autofocus
        autoFocus
        onFocus={(e) =>
          // Focus starts at end of text.
          e.target.setSelectionRange(text.length, text.length)
        }
        onKeyDown={(e) => {
          if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) {
            onSave(text)
          }
        }}
      />
      <IconButton aria-label="Save question" onClick={() => onSave(text)} size="xs">
        <CheckIcon className="text-primary-700 h-4 w-4" aria-hidden />
      </IconButton>
      <IconButton aria-label="Cancel editing question" onClick={() => setEditing(false)} size="xs">
        <XMarkIcon className="text-ink-600 h-4 w-4" aria-hidden />
      </IconButton>
    </div>
  )
}
