import clsx from 'clsx'
import Image from 'next/image'
import { useState } from 'react'

import { DEFAULT_AVATAR_URL } from 'common/user'

const colors = [
  'bg-[#dce9ff] text-[#1c49aa]',
  'bg-[#ccf5ea] text-[#076855]',
  'bg-[#ffebbf] text-[#874808]',
  'bg-[#f9dbea] text-[#98245c]',
  'bg-[#e6ddff] text-[#6034b0]',
  'bg-[#ffddd1] text-[#a23a1d]',
]

// Always paired with the member's name. Keep the same footprint if a photo fails.
export function MemberAvatar(props: { name: string; url?: string | null; className?: string }) {
  const { name, url, className = 'h-6 w-6 text-xs' } = props
  const [failed, setFailed] = useState<string>()
  const letters = name
    .trim()
    .split(/\s+/)
    .slice(0, 2)
    .map((word) => Array.from(word)[0])
    .join('')
  const index = Array.from(name).reduce((n, c) => (n * 31 + c.charCodeAt(0)) % colors.length, 0)
  return (
    <span
      aria-hidden
      className={clsx(
        'inline-flex shrink-0 items-center justify-center overflow-hidden rounded-full font-bold leading-none',
        colors[index],
        className
      )}
    >
      {url && url !== DEFAULT_AVATAR_URL && url !== failed && !/\.gif(\?|$)/i.test(url) ? (
        <Image
          alt=""
          unoptimized
          src={url}
          width={48}
          height={48}
          className="h-full w-full object-cover"
          onError={() => setFailed(url)}
        />
      ) : (
        letters.toUpperCase() || '?'
      )}
    </span>
  )
}
