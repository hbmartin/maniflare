import clsx from 'clsx'
import { type ReactNode, useId, useState } from 'react'

import { COVER_EMOJI_CHOICES } from 'common/util/cover-emoji-choices'
import { coverEmojiFor } from 'common/util/cover-emoji'

/**
 * The market's cover emoji, shown big on its card. "From the title"
 * (`value` undefined) guesses it from the question, and follows the
 * question as it changes. An emoji picked stays put, even the one the
 * question would pick. A `photo` shows in its place, as on the card, and
 * `children` go under the choices.
 */
export function CoverEmojiPicker(props: {
  question: string
  value: string | undefined
  onChange: (emoji: string | undefined) => void
  photo?: string
  children?: ReactNode
}) {
  const { question, value, onChange, children } = props
  const guess = coverEmojiFor({ question })
  const shown = value ?? guess
  // The emoji stands in for a photo that doesn't load, as on the card.
  const [failed, setFailed] = useState<string>()
  const photo = props.photo !== failed ? props.photo : undefined
  const name = useId()
  const choice = (checked: boolean) =>
    clsx(
      'has-focus-visible:ring-primary-500 relative grid h-10 place-items-center rounded-lg border-2 text-xl has-focus-visible:ring-2',
      checked ? 'border-primary-700 bg-primary-100' : 'hover:bg-ink-100 border-transparent'
    )
  // Over the whole choice, unseen, so a tap lands on it.
  const input = 'absolute inset-0 m-0 cursor-pointer appearance-none opacity-0'
  return (
    <fieldset>
      <legend className="text-ink-1000 text-lg font-semibold">Cover</legend>
      <p className="text-ink-600 mb-2 text-sm">
        Shown big on the market’s card. Until you pick one, it’s chosen from the title.
      </p>
      <div className="flex items-start gap-3">
        <span
          aria-hidden
          className="bg-highlight-100 border-ink-1000 dark:border-ink-300 grid h-14 w-14 shrink-0 place-items-center overflow-hidden rounded-xl border-2 text-[30px]"
        >
          {photo ? (
            // eslint-disable-next-line @next/next/no-img-element -- a small, uploaded cover
            <img
              alt=""
              src={photo}
              onError={() => setFailed(photo)}
              className="h-full w-full object-cover"
            />
          ) : (
            shown
          )}
        </span>
        {/* Native radios: one Tab stop, and the arrow keys move the pick. */}
        <div className="flex flex-wrap gap-1" role="radiogroup" aria-label="Cover emoji">
          <label className={clsx(choice(value === undefined), 'grid-flow-col gap-1.5 px-2.5')}>
            <input
              type="radio"
              name={name}
              value=""
              checked={value === undefined}
              aria-label="From the title"
              onChange={() => onChange(undefined)}
              className={input}
            />
            <span aria-hidden>{guess}</span>
            <span aria-hidden className="text-ink-1000 text-sm font-semibold">
              From the title
            </span>
          </label>
          {COVER_EMOJI_CHOICES.map((emoji) => (
            <label key={emoji} className={clsx(choice(value === emoji), 'w-10')}>
              <input
                type="radio"
                name={name}
                value={emoji}
                checked={value === emoji}
                aria-label={emoji}
                onChange={() => onChange(emoji)}
                className={input}
              />
              <span aria-hidden>{emoji}</span>
            </label>
          ))}
        </div>
      </div>
      {children}
    </fieldset>
  )
}
