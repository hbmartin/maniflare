import { useRouter } from 'next/router'
import { useEffect, useState } from 'react'
import toast from 'react-hot-toast'

import { User } from 'common/user'
import { api } from 'web/lib/api/api'
import { Button } from '../buttons/button'
import { Col } from '../layout/col'
import { Modal } from '../layout/modal'
import { Row } from '../layout/row'
import { InfoTip } from '../widgets/info-tip'
import ShortToggle from '../widgets/short-toggle'
import { Title } from '../widgets/title'

/** Whether the bet dialog warns before a large bet or one that moves the Chance a lot. */
export function BetWarningsSetting(props: { user: User }) {
  const { user } = props
  const [betWarnings, setBetWarnings] = useState(!user.optOutBetWarnings)
  return (
    <Row className="items-center justify-between gap-3">
      <span className="flex items-center gap-1">
        Warn me before a big bet
        <InfoTip title="Bet warnings">
          A warning before a bet that uses a large part of your balance, or that would move the
          chance a lot.
        </InfoTip>
      </span>
      <ShortToggle
        on={betWarnings}
        ariaLabel="Warn me before a big bet"
        setOn={(enabled) => {
          setBetWarnings(enabled)
          api('me/update', { optOutBetWarnings: !enabled })
        }}
      />
    </Row>
  )
}

export function MarkSelfAsBotButton(props: { user: User }) {
  const { user } = props
  const router = useRouter()
  const [showModal, setShowModal] = useState(false)
  const [countdown, setCountdown] = useState(10)
  const [submitting, setSubmitting] = useState(false)

  useEffect(() => {
    if (!showModal) {
      setCountdown(10)
      return
    }
    if (countdown <= 0) return
    const timer = setTimeout(() => setCountdown(countdown - 1), 1000)
    return () => clearTimeout(timer)
  }, [showModal, countdown])

  const handleConfirm = async () => {
    setSubmitting(true)
    try {
      await api('set-bot-status', { userId: user.id, isBot: true })
      toast.success('Marked as a bot')
      router.reload()
    } catch (e: any) {
      toast.error(e.message ?? 'Failed to update bot status')
    } finally {
      setSubmitting(false)
    }
  }

  return (
    <>
      <Button color="gray-outline" size="xs" onClick={() => setShowModal(true)}>
        Mark me as a bot
      </Button>
      <Modal open={showModal} setOpen={setShowModal} size="md">
        <Col className="bg-canvas-0 gap-4 rounded-xl p-6">
          <Title className="mb-0!">Mark yourself as a bot</Title>
          <div className="text-ink-700 space-y-3 text-sm leading-relaxed">
            <p>
              This will <b>permanently</b> mark you as a bot. This action <b>cannot be undone</b>{' '}
              without contacting a Mod.
            </p>
            <p className="font-semibold">Bots:</p>
            <ul className="list-disc space-y-1 pl-5">
              <li>Display a "Bot" badge next to your name</li>
              <li>Are excluded from leagues and placed in the Silicon division</li>
              <li>Do not earn market creators a bonus when they bet</li>
              <li>Are excluded from importance score calculations</li>
              <li>Cannot earn bonuses for other members</li>
            </ul>
            <p>
              Only do this if you are an automated system (a betting bot, an API script, etc.), not
              a human.
            </p>
          </div>
          <Row className="mt-2 justify-end gap-3">
            <Button color="gray-outline" onClick={() => setShowModal(false)}>
              Cancel
            </Button>
            <Button
              color="red"
              disabled={countdown > 0 || submitting}
              loading={submitting}
              onClick={handleConfirm}
            >
              {countdown > 0 ? `I understand (${countdown}s)` : 'Mark as bot permanently'}
            </Button>
          </Row>
        </Col>
      </Modal>
    </>
  )
}
