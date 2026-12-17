import {
  FloatingPortal,
  autoUpdate,
  flip,
  offset,
  safePolygon,
  shift,
  useDismiss,
  useFloating,
  useFocus,
  useHover,
  useInteractions,
  useMergeRefs,
  useRole,
} from '@floating-ui/react'
import clsx from 'clsx'
import { FullUser } from 'common/api/user-types'
import {
  Children,
  HTMLAttributes,
  ReactElement,
  Ref,
  cloneElement,
  forwardRef,
  useEffect,
  useState,
} from 'react'
import { SimpleCopyTextButton } from 'web/components/buttons/copy-link-button'
import { useAdminOrMod } from 'web/hooks/use-admin'
import { useAPIGetter } from 'web/hooks/use-api-getter'
import { useFollowers, useFollows } from 'web/hooks/use-follows'
import { useUserBans } from 'web/hooks/use-user-bans'
import { getFullUserById } from 'web/lib/api/users'
import { FollowButton } from '../buttons/follow-button'
import { Col } from '../layout/col'
import { Row } from '../layout/row'
import SuperBanControl from '../SuperBanControl'
import { Avatar } from '../widgets/avatar'
import { DateTime } from '../widgets/date-time'
import { Linkify } from '../widgets/linkify'
import { ProfileUsername } from 'web/components/user/profile-username'
import { MOD_ACTION_TEXT_CLASS } from '../moderation/mod-action'

type UserHovercardProps = {
  children: React.ReactNode
  userId: string
  className?: string | undefined
  asChild?: boolean
  stopClickPropagation?: boolean
}

export function UserHovercard({
  children,
  userId,
  className,
  asChild = false,
  stopClickPropagation = false,
}: UserHovercardProps) {
  const [open, setOpen] = useState(false)
  const [modalOpen, setModalOpen] = useState(false)

  const { refs, floatingStyles, context } = useFloating({
    open,
    onOpenChange: (newOpen) => {
      // Don't close while modal is open
      if (!newOpen && modalOpen) return
      setOpen(newOpen)
    },
    whileElementsMounted: autoUpdate,
    placement: 'bottom-start',
    middleware: [offset(8), flip(), shift({ padding: 4 })],
    strategy: 'fixed',
  })

  const { getReferenceProps, getFloatingProps } = useInteractions([
    useHover(context, {
      delay: { open: 150, close: 300 },
      handleClose: safePolygon({ buffer: -0.5 }),
      enabled: !modalOpen,
    }),
    useFocus(context),
    useDismiss(context, { enabled: !modalOpen }),
    useRole(context, { role: 'dialog' }),
  ])

  const child = asChild
    ? (Children.only(children) as ReactElement<
        HTMLAttributes<HTMLElement> & { ref?: Ref<HTMLElement> }
      >)
    : null
  const referenceRef = useMergeRefs([refs.setReference, child?.props.ref])

  return (
    <>
      {child ? (
        cloneElement(child, {
          ...getReferenceProps(child.props),
          ref: referenceRef,
          className: clsx(child.props.className, className),
        })
      ) : (
        <button
          ref={referenceRef}
          className={clsx('inline-flex', className)}
          {...getReferenceProps()}
        >
          {children}
        </button>
      )}
      {open && (
        <FloatingPortal>
          <div
            ref={refs.setFloating}
            className="fixed z-40"
            style={floatingStyles}
            {...getFloatingProps({
              onClick: stopClickPropagation ? (event) => event.stopPropagation() : undefined,
            })}
          >
            <FetchUserHovercardContent userId={userId} onModalOpenChange={setModalOpen} />
          </div>
        </FloatingPortal>
      )}
    </>
  )
}

const FetchUserHovercardContent = forwardRef(
  (
    { userId, onModalOpenChange }: { userId: string; onModalOpenChange?: (open: boolean) => void },
    ref: Ref<HTMLDivElement>
  ) => {
    const [user, setUser] = useState<FullUser | null>(null)
    const { bans: userBans } = useUserBans(userId)

    useEffect(() => {
      getFullUserById(userId).then(setUser)
    }, [userId])

    const followingIds = useFollows(userId)
    const followerIds = useFollowers(userId)
    const isMod = useAdminOrMod()
    const { data: lastActiveData } = useAPIGetter('get-user-last-active-time', {
      userId,
    })
    const lastActiveTime = Math.max(lastActiveData?.lastActiveTime ?? 0, user?.lastBetTime ?? 0)

    return user ? (
      <div
        ref={ref}
        className="animate-slide-up-and-fade divide-ink-300 bg-canvas-0 text-ink-1000 ring-ink-1000/5 relative z-30 w-56 divide-y rounded-md shadow-lg ring-1 focus:outline-hidden"
      >
        <div className="relative z-10 px-4 py-3">
          <Row className="items-start justify-between">
            <div className="group">
              <Avatar
                username={user.username}
                name={user.name}
                userId={user.id}
                avatarUrl={user.avatarUrl}
                size="lg"
              />
            </div>
            <FollowButton userId={userId} size="xs" />
          </Row>

          <ProfileUsername
            className={'text-lg font-bold'}
            user={user}
            followsYou={false}
            bans={userBans}
          />

          {user.bio && (
            <div className="sm:text-md mt-1 line-clamp-5 text-sm">
              <Linkify text={user.bio}></Linkify>
            </div>
          )}

          <Col className="mt-3 gap-1">
            <Row className="gap-4 text-sm">
              <div>
                <span className="font-semibold">{followingIds?.length ?? ''}</span> Following
              </div>
              <div>
                <span className="font-semibold">{followerIds?.length ?? ''}</span> Followers
              </div>
            </Row>

            <Row className="gap-4 text-sm">
              <div className="text-ink-400">
                Joined <DateTime time={user.createdTime} format="date" />
              </div>
              {isMod && (
                <SimpleCopyTextButton
                  text={user.id}
                  tooltip="Copy member ID"
                  className={clsx('px-1! py-px!', MOD_ACTION_TEXT_CLASS)}
                  eventTrackingName={'admin copy user id'}
                />
              )}
            </Row>
          </Col>
        </div>

        <div className="relative z-10 py-1">
          <Row className="items-center justify-between px-4 py-2">
            <div className="text-ink-700 text-sm">
              <span className="font-semibold">Last active:</span>{' '}
              {lastActiveTime === 0 ? 'Never' : <DateTime time={lastActiveTime} />}
            </div>
            {isMod && <SuperBanControl userId={userId} onModalOpenChange={onModalOpenChange} />}
          </Row>
        </div>
      </div>
    ) : null
  }
)
