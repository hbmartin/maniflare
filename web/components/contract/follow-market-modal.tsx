import { Col } from 'web/components/layout/col'
import { Modal } from 'web/components/layout/modal'
import { BookmarkIcon } from '@heroicons/react/20/solid'
import clsx from 'clsx'
import { TRADE_TERM } from 'common/envs/constants'

export const FollowMarketModal = (props: {
  open: boolean
  setOpen: (b: boolean) => void
  title?: string
}) => {
  const { open, setOpen, title = 'Following markets' } = props
  return (
    <Modal open={open} setOpen={setOpen} ariaLabel={title}>
      <Col className="bg-canvas-0 items-center gap-4 rounded-md px-8 py-6">
        <BookmarkIcon className={clsx('h-20 w-20')} aria-hidden="true" />
        <h2 className="text-xl">{title}</h2>
        <Col className={'gap-2'}>
          <span className={'text-primary-700'}>What does following mean?</span>
          <span className={'ml-2'}>
            Find markets you follow in Markets → Following. You also follow a market automatically
            when you {TRADE_TERM} or comment on it. Manage your alerts in notification settings.
          </span>
        </Col>
      </Col>
    </Modal>
  )
}
