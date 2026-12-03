import { XIcon } from '@heroicons/react/outline'
import clsx from 'clsx'
import Link from 'next/link'

import { IconButton } from '../buttons/button'
import { Row } from '../layout/row'

export function Banner(props: {
  setShowBanner?: (show: boolean) => void
  className?: string
  children: React.ReactNode
  link?: string
  target?: '_blank' | '_self'
  // For banners on a dark background, where the default icon colour is lost.
  dismissIconClassName?: string
}) {
  const {
    setShowBanner,
    className,
    children,
    link,
    target = '_blank',
    dismissIconClassName = 'text-ink-700',
  } = props
  return (
    <Row
      className={clsx(
        className,
        'text-ink-900 bg-primary-100 z-10 justify-between gap-4'
      )}
    >
      {link ? (
        <Link
          target={target}
          href={link}
          className="pl-4"
          rel="noopener noreferrer"
        >
          {children}
        </Link>
      ) : (
        <div className={'pl-4'}>{children}</div>
      )}

      {setShowBanner && (
        <IconButton
          aria-label="Dismiss banner"
          className={'h-8'}
          size={'sm'}
          onClick={() => {
            setShowBanner(false)
          }}
        >
          <XIcon className={clsx(dismissIconClassName, 'h-5 w-5')} />
        </IconButton>
      )}
    </Row>
  )
}

export function DowntimeBanner() {
  const maintainanceBannerEnabled = false
  if (!maintainanceBannerEnabled) return null
  return (
    <Banner className=" bg-primary-100 hover:bg-primary-200 dark:text-primary-800 text-primary-700  hover:text-primary-900 items-center py-2  transition-colors">
      ⚠️ Manifold will be down at 9PM PT for about 2 hours, as we upgrade our
      financial infrastructure.
    </Banner>
  )
}
