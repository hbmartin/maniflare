import { useMemo, useState } from 'react'
import clsx from 'clsx'
import { EllipsisHorizontalIcon } from '@heroicons/react/20/solid'
import { MANALINK_COPY_EVENT } from 'common/events'
import { formatMoney } from 'common/util/format'
import { Col } from 'web/components/layout/col'
import { Row } from 'web/components/layout/row'
import { IconButton } from './buttons/button'
import { CopyLinkOrShareButton } from 'web/components/buttons/copy-link-button'
import { ManalinkClaim, ManalinkInfo } from 'common/manalink'
import Logo from 'web/public/logo.svg'
import { useDisplayUserById } from 'web/hooks/use-users'
import { useNowAtDeadlines } from 'web/hooks/use-now-at-deadlines'
import { DateTime } from './widgets/date-time'

export function linkClaimed(info: ManalinkInfo, numClaims: number) {
  return (
    (info.maxUses != null && numClaims >= info.maxUses) ||
    (info.expiresTime != null && info.expiresTime < Date.now())
  )
}

export function ManalinkCard(props: {
  info: ManalinkInfo
  numClaims: number
  className?: string
  preview?: boolean
}) {
  const { info, numClaims, className, preview = false } = props
  const { expiresTime, maxUses, amount, message } = info
  return (
    <Col>
      <Col
        className={clsx(
          className,
          'min-h-20 group rounded-lg drop-shadow-xs transition-all',
          getManalinkFill(info, numClaims)
        )}
      >
        <Col className="mx-4 -mb-4 mt-2 text-right text-sm">
          <div>
            {maxUses != null ? `${maxUses - numClaims}/${maxUses} uses left` : `Unlimited use`}
          </div>
          <div>{expiresTime != null ? <Expiration time={expiresTime} /> : 'Never expires'}</div>
        </Col>

        <Logo
          aria-hidden="true"
          className={clsx(
            'block h-1/3 w-1/3 self-center stroke-current transition-all group-hover:rotate-12',
            preview ? 'my-2' : 'w-1/2 md:mb-6 md:h-1/2'
          )}
        />
        <Row className="bg-canvas-0 rounded-b-lg p-4">
          <div
            className={clsx('mb-1 text-xl tabular-nums', getManalinkAmountColor(info, numClaims))}
          >
            {formatMoney(amount)}
          </div>
        </Row>
      </Col>
      <div className="text-md text-ink-500 mb-4 mt-2">{message}</div>
    </Col>
  )
}

export function ManalinkCardFromView(props: {
  info: ManalinkInfo
  claims: ManalinkClaim[]
  className?: string
  highlightedSlug: string
}) {
  const { info, claims, className, highlightedSlug } = props
  const { message, amount, expiresTime, maxUses } = info
  const [showDetails, setShowDetails] = useState(false)
  return (
    <Col>
      <Col
        className={clsx(
          'group z-10 rounded-lg drop-shadow-xs transition-all hover:drop-shadow-lg',
          className,
          info.slug === highlightedSlug ? 'shadow-primary-400 shadow-md' : ''
        )}
      >
        <Col
          className={clsx(
            'relative rounded-t-lg transition-all',
            getManalinkFill(info, claims.length)
          )}
          onClick={() => setShowDetails(!showDetails)}
        >
          {showDetails && (
            <ClaimsList
              className="bg-canvas-0 text-ink-1000 absolute h-full w-full opacity-90"
              claims={claims}
            />
          )}
          <Col className="mx-4 -mb-4 mt-2 text-right text-sm">
            <div>
              {maxUses != null
                ? `${maxUses - claims.length}/${maxUses} uses left`
                : `Unlimited use`}
            </div>
            <div>{expiresTime != null ? <Expiration time={expiresTime} /> : 'Never expires'}</div>
          </Col>
          <Logo
            aria-hidden="true"
            className="my-auto block w-1/3 select-none self-center stroke-current py-3"
          />
        </Col>
        <Row className="bg-canvas-0 relative w-full rounded-b-lg px-4 py-2 align-middle text-lg">
          <div className={clsx('my-auto mb-1 w-full', getManalinkAmountColor(info, claims.length))}>
            {formatMoney(amount)}
          </div>

          <CopyLinkOrShareButton
            url={getManalinkUrl(info.slug)}
            tooltip="Copy link to Manalink"
            eventTrackingName={MANALINK_COPY_EVENT}
          />
          <IconButton
            size="xs"
            aria-label={showDetails ? 'Hide claim details' : 'Show claim details'}
            onClick={() => setShowDetails(!showDetails)}
            className={clsx(showDetails ? ' text-primary-600 hover:text-primary-700' : '')}
          >
            <EllipsisHorizontalIcon className="h-5 w-5" />
          </IconButton>
        </Row>
      </Col>
      <div className="text-ink-600 mb-4 mt-2 text-sm">{message || ''}</div>
    </Col>
  )
}

function ClaimsList(props: { claims: ManalinkClaim[]; className: string }) {
  const { claims, className } = props
  return (
    <>
      <Col className={clsx('px-4 py-2', className)}>
        <div className="text-md mb-1 mt-2 w-full font-semibold">Claimed by...</div>
        <div className="overflow-auto">
          {claims.length > 0 ? (
            <>
              {claims.map((claim, i) => (
                <Row key={i}>
                  <Claim claim={claim} />
                </Row>
              ))}
            </>
          ) : (
            <div className="h-full">
              No one has claimed this manalink yet! Share your manalink to start spreading the
              wealth.
            </div>
          )}
        </div>
      </Col>
    </>
  )
}

function Claim(props: { claim: ManalinkClaim }) {
  const { claim } = props
  const who = useDisplayUserById(claim.userId)
  return (
    <Row className="my-1 gap-2 text-sm">
      <div>{who?.name || 'Loading...'}</div>
      <DateTime time={claim.ts} className="text-ink-500" />
    </Row>
  )
}

// A Manalink still to claim is in the instance's colour; a used-up one is grey.
function getManalinkFill(info: ManalinkInfo, numClaims: number) {
  return linkClaimed(info, numClaims)
    ? 'bg-ink-200 text-ink-700'
    : 'bg-primary-solid text-on-primary'
}

function getManalinkAmountColor(info: ManalinkInfo, numClaims: number) {
  return linkClaimed(info, numClaims) ? 'text-ink-500' : 'text-ink-1000'
}

function getManalinkUrl(slug: string) {
  return `${location.protocol}//${location.host}/link/${slug}`
}

/** "Expires in 9 days", and once passed, "Expired Dec 25". */
function Expiration(props: { time: number }) {
  const { time } = props
  const deadlines = useMemo(() => [time], [time])
  const now = useNowAtDeadlines(deadlines)
  return (
    <span>
      {time <= now ? 'Expired' : 'Expires'} <DateTime time={time} format="deadline" />
    </span>
  )
}
