import { XMarkIcon } from '@heroicons/react/24/outline'
import clsx from 'clsx'
import { useEffect, useRef } from 'react'
import { trackCallback } from 'web/lib/service/analytics'
import { IconButton } from '../buttons/button'
import { Input } from '../widgets/input'
import { LoadingIndicator } from '../widgets/loading-indicator'

export const SearchInput = (props: {
  value: string
  setValue: (value: string) => void
  placeholder?: string
  autoFocus?: boolean | 'desktop'
  loading?: boolean
  inputId?: string
  listboxId?: string
  instructionsId?: string
  expanded?: boolean
}) => {
  const {
    value,
    setValue,
    placeholder,
    autoFocus,
    loading,
    inputId,
    listboxId,
    instructionsId,
    expanded,
  } = props
  const hasQuery = value !== ''
  const inputRef = useRef<HTMLInputElement>(null)
  const focusOnDesktopMount = useRef(autoFocus === 'desktop')

  useEffect(() => {
    if (focusOnDesktopMount.current && window.matchMedia('(min-width: 1024px)').matches) {
      inputRef.current?.focus({ preventScroll: true })
    }
  }, [])

  return (
    <div className="relative w-full">
      <Input
        id={inputId}
        ref={inputRef}
        type="text"
        inputMode="search"
        role="combobox"
        aria-autocomplete="list"
        aria-controls={listboxId}
        aria-describedby={instructionsId}
        aria-expanded={expanded}
        aria-label={placeholder ?? 'Search markets'}
        value={value}
        onChange={(e) => setValue(e.target.value)}
        onBlur={trackCallback('search', { query: value })}
        placeholder={placeholder ?? 'Search'}
        // eslint-disable-next-line jsx-a11y/no-autofocus -- the field just opened
        autoFocus={autoFocus === true}
        className={clsx('w-full', hasQuery && 'pr-10')}
        showSearchIcon
      />
      {hasQuery && (
        <IconButton
          aria-label="Clear search"
          className="absolute right-2 top-1/2 -translate-y-1/2"
          onClick={() => setValue('')}
        >
          {loading ? (
            <LoadingIndicator size="sm" />
          ) : (
            <XMarkIcon className="h-5 w-5 rounded-full" />
          )}
        </IconButton>
      )}
    </div>
  )
}
