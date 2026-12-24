import Router from 'next/router'
import clsx from 'clsx'
import { memo, MouseEvent, useState } from 'react'
import Image from 'next/image'

import { DEFAULT_AVATAR_URL } from 'common/user'
import { AvatarBadge, useWearsBadge } from 'web/components/club-style/club-badges'

export type AvatarSizeType = '2xs' | 'xs' | 'sm' | 'md' | 'lg' | 'xl'

const SIZES = {
  '2xs': { px: 16, box: 'h-4 w-4 text-[0.5rem]' },
  xs: { px: 24, box: 'h-6 w-6 text-[0.625rem]' },
  sm: { px: 32, box: 'h-8 w-8 text-xs' },
  md: { px: 40, box: 'h-10 w-10 text-sm' },
  lg: { px: 48, box: 'h-12 w-12 text-base' },
  xl: { px: 96, box: 'h-24 w-24 text-3xl' },
}

// Pastel initials until a Member adds a photo: each Member keeps one of these,
// picked from their id. No blue, which the
// Club's palette leaves out, and no purple, so none reads as a badge.
const PASTELS = [
  'bg-stone-200 text-stone-800 dark:bg-stone-700 dark:text-stone-100',
  'bg-red-100 text-red-800 dark:bg-red-900 dark:text-red-100',
  'bg-stone-700 text-stone-50 dark:bg-stone-200 dark:text-stone-800',
  'bg-green-100 text-green-800 dark:bg-green-900 dark:text-green-100',
  'bg-lime-100 text-lime-800 dark:bg-lime-900 dark:text-lime-100',
  'bg-amber-100 text-amber-800 dark:bg-amber-900 dark:text-amber-100',
  'bg-orange-100 text-orange-800 dark:bg-orange-900 dark:text-orange-100',
  'bg-pink-100 text-pink-800 dark:bg-pink-900 dark:text-pink-100',
]

/** The same pastel for a Member everywhere: a hash of their id (or username). */
export function avatarPastel(key: string) {
  let hash = 0
  for (const char of key) hash = (hash * 31 + char.charCodeAt(0)) >>> 0
  return PASTELS[hash % PASTELS.length]
}

/** Up to two initials: the first letters of the name's first two words. */
export function avatarInitials(name: string) {
  const words = name.trim().replace(/^@/, '').split(/\s+/)
  const letters = words
    .slice(0, 2)
    .map((word) => Array.from(word)[0] ?? '')
    .join('')
  return letters.toUpperCase() || '?'
}

const isPhoto = (url: string | undefined): url is string =>
  !!url && url !== DEFAULT_AVATAR_URL && !/\.gif(\?|$)/i.test(url)

export const Avatar = memo(
  (props: {
    username?: string
    /** The Member's name, for their initials; their username if not given. */
    name?: string
    /** The Member's id, which picks their pastel; their username if not given. */
    userId?: string
    avatarUrl?: string
    noLink?: boolean
    size?: AvatarSizeType
    className?: string
    preventDefault?: boolean
    /** @deprecated Ignored: an avatar no longer marks new Members. */
    createdTime?: number
  }) => {
    const { username, name, userId, avatarUrl, noLink, size = 'md', className } = props
    const { preventDefault } = props
    // A photo that fails to load (a 403 from its host, say) falls back to initials.
    const [failed, setFailed] = useState<string>()
    const wearsBadge = useWearsBadge(userId ?? username)
    const { px, box } = SIZES[size]
    const label = name ?? username

    const onClick = (e: MouseEvent) => {
      if (!noLink && username) {
        if (preventDefault) {
          e.preventDefault()
        }
        e.stopPropagation()
        Router.push(`/${username}`)
      }
    }

    const member = userId ?? username
    const badge = <AvatarBadge member={member} />
    if (isPhoto(avatarUrl) && avatarUrl !== failed) {
      const photo = (
        <Image
          width={px}
          height={px}
          className={clsx(
            'bg-canvas-0 my-0 block shrink-0 rounded-full object-cover',
            box,
            !noLink && 'cursor-pointer',
            className
          )}
          src={avatarUrl}
          onClick={onClick}
          alt={`${username ?? 'Unknown member'} avatar`}
          onError={() => setFailed(avatarUrl)}
        />
      )
      // A photo can't hold its badge: a box around it does, for those wearing one.
      return wearsBadge ? (
        <span className="relative inline-flex shrink-0">
          {photo}
          {badge}
        </span>
      ) : (
        photo
      )
    }
    return (
      // eslint-disable-next-line jsx-a11y/click-events-have-key-events, jsx-a11y/no-noninteractive-element-interactions -- the name beside it is the link
      <span
        role="img"
        aria-label={`${username ?? 'Unknown member'} avatar`}
        className={clsx(
          'relative flex shrink-0 select-none items-center justify-center rounded-full font-semibold leading-none',
          box,
          label ? avatarPastel(userId ?? username ?? label) : 'bg-ink-200 text-ink-600',
          !noLink && username && 'cursor-pointer',
          className
        )}
        onClick={onClick}
      >
        {label ? avatarInitials(label).slice(0, size === '2xs' ? 1 : 2) : '?'}
        {badge}
      </span>
    )
  }
)

/** A neutral circle where no Member is known yet. */
export function EmptyAvatar(props: {
  className?: string
  size?: number
  /** Kept for callers; a group shows the same circle. */
  multi?: boolean
}) {
  const { className, size = 8 } = props
  return <div className={clsx(`h-${size} w-${size} bg-ink-200 shrink-0 rounded-full`, className)} />
}
