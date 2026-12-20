import clsx from 'clsx'
import { useId } from 'react'

import { COVER_EMOJI_CHOICES } from 'common/util/cover-emoji-choices'
import { coverEmojiFor } from 'common/util/cover-emoji'

/**
 * The market's cover emoji, shown big on its card. Until the creator picks
 * one it is guessed from the title; picking the guess again keeps it
 * guessed.
 */
export function CoverEmojiPicker(props: {
  question: string
  value: string | undefined
  onChange: (emoji: string | undefined) => void
}) {
  const { question, value, onChange } = props
  const guess = coverEmojiFor({ question })
  const shown = value ?? guess
  const name = useId()
  return (
    <fieldset>
      <legend className="text-ink-1000 text-lg font-semibold">Cover</legend>
      <p className="text-ink-600 mb-2 text-sm">
        Shown big on the market’s card. Until you pick one, it’s chosen from the title.
      </p>
      <div className="flex items-start gap-3">
        <span
          aria-hidden
          className="bg-highlight-100 border-ink-1000 dark:border-ink-300 grid h-14 w-14 shrink-0 place-items-center rounded-xl border-2 text-[30px]"
        >
          {shown}
        </span>
        {/* Native radios: one Tab stop, and the arrow keys move the pick. */}
        <div className="flex flex-wrap gap-1" role="radiogroup" aria-label="Cover emoji">
          {COVER_EMOJI_CHOICES.map((emoji) => {
            const picked = value === emoji || (value === undefined && emoji === guess)
            return (
              <label
                key={emoji}
                className={clsx(
                  'has-focus-visible:ring-primary-500 relative grid h-10 w-10 place-items-center rounded-lg border-2 text-xl has-focus-visible:ring-2',
                  picked
                    ? 'border-primary-700 bg-primary-100'
                    : 'hover:bg-ink-100 border-transparent'
                )}
              >
                <input
                  type="radio"
                  name={name}
                  value={emoji}
                  checked={picked}
                  aria-label={emoji}
                  onChange={() => onChange(emoji === guess ? undefined : emoji)}
                  // Over the whole choice, unseen, so a tap lands on it.
                  className="absolute inset-0 m-0 cursor-pointer appearance-none opacity-0"
                />
                <span aria-hidden>{emoji}</span>
              </label>
            )
          })}
        </div>
      </div>
    </fieldset>
  )
}
