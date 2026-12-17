import clsx from 'clsx'
import { forwardRef, ReactNode, Ref } from 'react'
import { LoadingIndicator } from 'web/components/widgets/loading-indicator'

export type SizeType = '2xs' | 'xs' | 'sm' | 'md' | 'lg' | 'xl' | '2xl'
/**
 * The four button styles, and none:
 * - indigo: the primary action, filled with the accent
 * - gray-outline: a secondary action
 * - red: danger, in a danger zone behind a confirmation; also Bet NO
 * - green: Bet YES
 * - gray-white: a ghost button, for an icon or a word
 */
type ButtonStyle = 'indigo' | 'gray-outline' | 'red' | 'green' | 'gray-white' | 'none'
export type ColorType = ButtonStyle | LegacyColorType

// TODO(stage 4): delete, with LegacyColorType, once the layout, chart and
// market parts use only the styles above. Older names render as the style
// that does the same job.
const LEGACY_COLORS = {
  amber: 'indigo',
  blue: 'indigo',
  yellow: 'indigo',
  purple: 'indigo',
  violet: 'indigo',
  azure: 'indigo',
  sienna: 'indigo',
  pink: 'indigo',
  gold: 'indigo',
  gradient: 'indigo',
  'gradient-pink': 'indigo',
  'gradient-amber': 'indigo',
  gray: 'gray-outline',
  'amber-outline': 'gray-outline',
  'sky-outline': 'gray-outline',
  'indigo-outline': 'gray-outline',
  'purple-outline': 'gray-outline',
  'yellow-outline': 'gray-outline',
  'white-outline': 'gray-outline',
  'green-outline': 'green',
  'red-outline': 'red',
  'indigo-white': 'gray-white',
} as const satisfies Record<string, ButtonStyle>
type LegacyColorType = keyof typeof LEGACY_COLORS

type NativeButtonProps = Omit<
  React.JSX.IntrinsicElements['button'],
  'className' | 'size' | 'color' | 'type' | 'disabled' | 'ref'
>

// Every size is at least 44px tall on phones, a thumb's tap target.
const sizeClasses = {
  '2xs': 'px-2 py-1 text-sm',
  xs: 'px-2.5 py-1.5 text-sm',
  sm: 'px-3 py-2 text-sm',
  md: 'px-4 py-2 text-sm',
  lg: 'px-4 py-2 text-base',
  xl: 'px-6 py-2.5 text-base',
  '2xl': 'px-6 py-3 text-xl',
}

const baseButtonClasses =
  'action-button inline-flex max-sm:min-h-11 items-center justify-center rounded-md font-semibold text-center transition-colors disabled:cursor-not-allowed'

const solid = 'text-white disabled:bg-ink-200 disabled:text-ink-500'

const colorClasses: Record<ButtonStyle, string> = {
  indigo: clsx(solid, 'bg-primary-500 hover:bg-primary-solid-hover'),
  'gray-outline':
    'bg-canvas-0 text-ink-800 ring-1 ring-inset ring-ink-300 hover:bg-ink-100 disabled:bg-canvas-0 disabled:text-ink-400 disabled:ring-ink-200',
  red: clsx(solid, 'bg-scarlet-solid hover:bg-scarlet-solid-hover'),
  green: clsx(solid, 'bg-teal-solid hover:bg-teal-solid-hover'),
  'gray-white':
    'text-ink-700 hover:bg-ink-100 hover:text-ink-900 disabled:bg-transparent disabled:text-ink-300',
  none: '',
}

const resolveColor = (color: ColorType): ButtonStyle =>
  color in LEGACY_COLORS ? LEGACY_COLORS[color as LegacyColorType] : (color as ButtonStyle)

export function buttonClass(size: SizeType, color: ColorType) {
  return clsx(baseButtonClasses, sizeClasses[size], colorClasses[resolveColor(color)])
}

export const Button = forwardRef(function Button(
  props: {
    className?: string
    size?: SizeType
    color?: ColorType
    type?: 'button' | 'reset' | 'submit'
    disabled?: boolean
    loading?: boolean
  } & NativeButtonProps,
  ref: Ref<HTMLButtonElement>
) {
  const {
    children,
    className,
    size = 'md',
    color = 'indigo',
    type = 'button',
    disabled = false,
    loading,
    ...rest
  } = props

  return (
    <button
      type={type}
      className={clsx(buttonClass(size, color), className)}
      disabled={disabled || loading}
      ref={ref}
      {...rest}
    >
      {loading && (
        <LoadingIndicator
          className="mr-2 w-fit self-stretch"
          size={size === '2xs' || size === 'xs' || size === 'sm' || size === 'md' ? 'sm' : 'md'}
          spinnerClassName="w-[unset]! aspect-square"
        />
      )}
      {children}
    </button>
  )
})

export function IconButton(
  props: {
    className?: string
    children?: ReactNode
    size?: SizeType
    type?: 'button' | 'reset' | 'submit'
    disabled?: boolean
  } & NativeButtonProps
) {
  const { children, className, size = 'md', type = 'button', disabled = false, ...rest } = props

  return (
    <Button
      type={type}
      size={size}
      color="gray-white"
      className={className}
      disabled={disabled}
      {...rest}
    >
      {children}
    </Button>
  )
}
