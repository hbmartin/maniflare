import clsx from 'clsx'
import Image from 'next/image'
import { useState } from 'react'

import { DEFAULT_AVATAR_URL } from 'common/user'
import { AvatarBadge } from 'web/components/club-style/club-badges'
import { avatarInitials, avatarPastel } from 'web/components/widgets/avatar'

// Always paired with the member's name. Keep the same footprint if a photo
// fails. Without a photo, the Member's initials on the pastel they have
// everywhere: picked from their id when the caller has it.
export function MemberAvatar(props: {
  name: string
  id?: string
  url?: string | null
  className?: string
}) {
  const { name, id, url, className = 'h-6 w-6 text-xs' } = props
  const [failed, setFailed] = useState<string>()
  return (
    <span
      aria-hidden
      className={clsx(
        'relative inline-flex shrink-0 items-center justify-center rounded-full font-bold leading-none',
        avatarPastel(id ?? name),
        className
      )}
    >
      <AvatarBadge member={id ?? name} />
      {url && url !== DEFAULT_AVATAR_URL && url !== failed && !/\.gif(\?|$)/i.test(url) ? (
        <Image
          alt=""
          unoptimized
          src={url}
          width={48}
          height={48}
          className="h-full w-full rounded-full object-cover"
          onError={() => setFailed(url)}
        />
      ) : (
        avatarInitials(name)
      )}
    </span>
  )
}
