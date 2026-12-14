/* eslint-disable no-restricted-syntax -- these strings name the classes the rule flags */
// Tailwind classes that generate no CSS still pass typecheck, lint and the
// build. These catch the kinds that have reached this codebase: classes
// Tailwind 4 removed (Tailwind 3 code, such as upstream Manifold's, still
// uses them) and aria-* variants that are neither built in nor defined in
// styles/globals.css. web/.eslintrc.js adds these to the same
// no-restricted-syntax list as ../.eslintrc.hook-args.js: ESLint replaces a
// rule's options rather than merging them.

// A class starts the string or follows a space or a variant's colon.
const start = '(^|[\\s:!])'
const end = '($|\\s)'

const removed = [
  '(bg|text|border|divide|ring|placeholder)-opacity-\\d+',
  'flex-(shrink|grow)(-0)?',
  'overflow-ellipsis',
  'decoration-(slice|clone)',
].join('|')
const removedClass = `${start}(${removed})${end}`

// Built in to Tailwind 4, plus `invalid`, defined with @custom-variant.
const ariaVariants = [
  'busy',
  'checked',
  'disabled',
  'expanded',
  'hidden',
  'pressed',
  'readonly',
  'required',
  'selected',
  'invalid',
].join('|')
const unknownAria = `${start}aria-(?!(${ariaVariants}):)[a-z-]+:`

const strings = (pattern) => [
  `Literal[value=/${pattern}/]`,
  `TemplateElement[value.raw=/${pattern}/]`,
]

module.exports = [
  {
    selector: strings(removedClass).join(', '),
    message:
      'Tailwind 4 removed this class, so it generates no CSS. Use the slash opacity (bg-black/50), shrink-0, grow, text-ellipsis or box-decoration-*. See "Misc coding tips" in AGENTS.md.',
  },
  {
    selector: strings(unknownAria).join(', '),
    message:
      'Tailwind has no aria-* variant by this name, so it generates no CSS. Use aria-[name=value]: or define it with @custom-variant in web/styles/globals.css.',
  },
]
