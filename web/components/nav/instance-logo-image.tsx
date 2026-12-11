import clsx from 'clsx'
import Image from 'next/image'
import { ReactNode, useState } from 'react'

import { useInstance } from 'web/lib/instance'

export function InstanceLogoImage(props: {
  className?: string
  fallback?: ReactNode
}) {
  const { logoUrl } = useInstance()
  const [failed, setFailed] = useState(false)
  if (!logoUrl || failed) return <>{props.fallback}</>

  return (
    <Image
      src={logoUrl}
      alt=""
      width={40}
      height={40}
      className={clsx('shrink-0 object-contain', props.className)}
      loading="eager"
      onError={() => setFailed(true)}
    />
  )
}
