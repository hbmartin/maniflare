import {
  ArrowDownIcon,
  ArrowUpIcon,
  PaperAirplaneIcon,
  QrCodeIcon,
  XMarkIcon,
} from '@heroicons/react/24/outline'
import clsx from 'clsx'
import { sortBy, uniq, uniqBy } from 'lodash'
import { useRouter } from 'next/router'
import { useEffect, useId, useState } from 'react'

import { useEvent } from 'client-common/hooks/use-event'
import { DisplayUser } from 'common/api/user-types'
import { instanceUrl } from 'common/instance-origin'
import { ManaPayTxn } from 'common/txn'
import { User } from 'common/user'
import { filterDefined } from 'common/util/array'
import { formatMoney, formatMoneyChange } from 'common/util/format'
import { Button } from 'web/components/buttons/button'
import { CopyLinkRow } from 'web/components/buttons/copy-link-button'
import { Col } from 'web/components/layout/col'
import { Modal } from 'web/components/layout/modal'
import { Page } from 'web/components/layout/page'
import { PageHeader } from 'web/components/layout/page-header'
import { Row } from 'web/components/layout/row'
import { SectionHeading } from 'web/components/layout/section-heading'
import { ModActionTag } from 'web/components/moderation/mod-action'
import { RelativeTimestamp } from 'web/components/relative-timestamp'
import { SelectUsers } from 'web/components/select-users'
import { SEO } from 'web/components/SEO'
import { UserHovercard } from 'web/components/user/user-hovercard'
import { AmountInput } from 'web/components/widgets/amount-input'
import { Avatar } from 'web/components/widgets/avatar'
import { ExpandingInput } from 'web/components/widgets/expanding-input'
import { InfoTip } from 'web/components/widgets/info-tip'
import { Linkify } from 'web/components/widgets/linkify'
import { LoadingIndicator } from 'web/components/widgets/loading-indicator'
import { QRCode } from 'web/components/widgets/qr-code'
import { TokenNumber } from 'web/components/widgets/token-number'
import { UserLink } from 'web/components/widgets/user-link'
import { useCanSendMana } from 'web/hooks/use-can-send-mana'
import { useUser } from 'web/hooks/use-user'
import { useUsers } from 'web/hooks/use-users'
import { api } from 'web/lib/api/api'

// Send mana (decision Q38): Send, Receive with a QR code, and the Member's
// Transfer history, or the whole Club's. A link or QR code opens Send with
// its recipient, amount and note filled in: /send-mana?to=<username>&a=10.

type Scope = 'yours' | 'club'

export default function SendManaPage() {
  const user = useUser()
  return (
    <Page trackPageView={'managrams page'}>
      <SEO
        title="Send mana"
        description="Send mana to another member, and see your transfers."
        url="/send-mana"
      />
      <div className="px-4 pb-10 lg:px-8">
        <PageHeader
          title="Send mana"
          tip={
            <InfoTip title="Send mana">
              Mana (Ṁ) is play money you can use to make predictions. The club can see transfers and
              any notes sent with them.
            </InfoTip>
          }
        />
        {user ? <SendMana user={user} /> : <LoadingIndicator />}
      </div>
    </Page>
  )
}

function SendMana(props: { user: User }) {
  const { user } = props
  const router = useRouter()
  const [sending, setSending] = useState(false)
  const [receiving, setReceiving] = useState(false)
  const [recipient, setRecipient] = useState<DisplayUser>()
  const [scope, setScope] = useState<Scope>('yours')
  const { transfers, failed, reload } = useTransfers(user.id, scope)

  const { to, a, msg } = router.query
  const linkTo = typeof to === 'string' && to !== user.username ? to : undefined
  const linkAmount = typeof a === 'string' && Number.isFinite(parseInt(a)) ? parseInt(a) : undefined
  // iOS adds a query param that breaks the message.
  const linkMessage = typeof msg === 'string' ? msg.replace(/\?nativePlatform=ios/g, '') : undefined

  // A link or QR code opens Send, with its recipient once they're found.
  useEffect(() => {
    if (!router.isReady || (!linkTo && linkAmount === undefined)) return
    if (!linkTo) {
      setSending(true)
      return
    }
    let current = true
    api('user/:username', { username: linkTo })
      .then(
        (found) => {
          if (current)
            setRecipient({
              id: found.id,
              name: found.name,
              username: found.username,
              avatarUrl: found.avatarUrl,
            })
        },
        () => {}
      )
      .finally(() => {
        if (current) setSending(true)
      })
    return () => {
      current = false
    }
  }, [router.isReady, linkTo, linkAmount])

  return (
    <>
      <div className="flex flex-wrap gap-3">
        <Button size="lg" className="min-h-11 gap-2" onClick={() => setSending(true)}>
          <PaperAirplaneIcon className="h-5 w-5" aria-hidden />
          Send
        </Button>
        <Button
          size="lg"
          color="gray-outline"
          className="min-h-11 gap-2"
          aria-haspopup="dialog"
          onClick={() => setReceiving(true)}
        >
          <QrCodeIcon className="h-5 w-5" aria-hidden />
          Receive
        </Button>
      </div>
      <p className="text-ink-600 mt-2 text-sm">
        Receive shows a QR code: a member who scans it with their phone can send you mana.
      </p>

      <section aria-labelledby="transfer-history" className="mt-8">
        <SectionHeading
          id="transfer-history"
          className="mb-3"
          end={<ScopeChoice scope={scope} setScope={setScope} />}
        >
          Transfer history
        </SectionHeading>
        {failed ? (
          <div role="alert" className="text-ink-700 text-center">
            Couldn’t load transfers.{' '}
            <button
              type="button"
              className="text-primary-700 min-h-11 font-semibold hover:underline"
              onClick={reload}
            >
              Try again
            </button>
          </div>
        ) : transfers === undefined ? (
          <LoadingIndicator />
        ) : transfers.length === 0 ? (
          <NoTransfers scope={scope} onSend={() => setSending(true)} />
        ) : (
          <TransferList transfers={transfers} me={scope === 'yours' ? user.id : undefined} />
        )}
      </section>

      {router.isReady && (
        <PaymentsModal
          toUser={recipient}
          fromUser={user}
          show={sending}
          setShow={setSending}
          defaultMessage={linkMessage}
          defaultAmount={linkAmount}
          onSuccess={reload}
        />
      )}
      <QRModal user={user} show={receiving} setShow={setReceiving} />
    </>
  )
}

/** The Member's transfers, sent and received, or the whole Club's; newest first. */
function useTransfers(userId: string, scope: Scope) {
  const [transfers, setTransfers] = useState<ManaPayTxn[]>()
  // A failed read isn't an empty history: it says so, with Try again.
  const [failed, setFailed] = useState(false)
  const [attempt, setAttempt] = useState(0)
  useEffect(() => {
    let current = true
    setTransfers(undefined)
    setFailed(false)
    const category = 'MANA_PAYMENT'
    const reads =
      scope === 'yours'
        ? [api('txns', { category, fromId: userId }), api('txns', { category, toId: userId })]
        : [api('txns', { category })]
    Promise.all(reads).then(
      (pages) => {
        if (!current) return
        const all = uniqBy(pages.flat() as ManaPayTxn[], 'id')
        setTransfers(sortBy(all, (txn) => -txn.createdTime))
      },
      (error) => {
        console.error('Could not load transfers', error)
        if (current) setFailed(true)
      }
    )
    return () => {
      current = false
    }
  }, [userId, scope, attempt])
  const reload = useEvent(() => setAttempt((n) => n + 1))
  return { transfers, failed, reload }
}

function ScopeChoice(props: { scope: Scope; setScope: (scope: Scope) => void }) {
  const { scope, setScope } = props
  return (
    <div role="group" aria-label="Show transfers" className="flex gap-1">
      {(
        [
          ['yours', 'Yours'],
          ['club', 'Whole club'],
        ] as const
      ).map(([value, label]) => (
        <button
          key={value}
          type="button"
          aria-pressed={scope === value}
          onClick={() => setScope(value)}
          className={clsx(
            'min-h-11 rounded-full border px-3 text-sm font-semibold transition-colors',
            scope === value
              ? 'border-primary-solid bg-primary-solid text-on-primary'
              : 'border-ink-300 text-ink-700 hover:bg-canvas-50 bg-canvas-0'
          )}
        >
          {label}
        </button>
      ))}
    </div>
  )
}

function NoTransfers(props: { scope: Scope; onSend: () => void }) {
  return (
    <div className="border-ink-200 bg-canvas-0 flex flex-col items-center gap-2 rounded-2xl border px-5 py-10 text-center">
      <p className="text-ink-1000 text-lg font-semibold">No transfers yet</p>
      <p className="text-ink-600">
        {props.scope === 'yours'
          ? 'Mana you send to other members, and mana they send you, shows here.'
          : 'When members send each other mana, it shows here.'}
      </p>
      <Button color="gray-outline" className="mt-2 min-h-11" onClick={props.onSend}>
        Send mana
      </Button>
    </div>
  )
}

/** Transfers, newest first. With `me`, each is signed from the Member's side. */
function TransferList(props: { transfers: ManaPayTxn[]; me?: string }) {
  const { transfers, me } = props
  const users = useUsers(uniq(transfers.flatMap((t) => [t.fromId, t.toId])))
  const byId = new Map(filterDefined(users ?? []).map((u) => [u.id, u]))
  return (
    <ul className="divide-ink-200 border-ink-200 bg-canvas-0 divide-y overflow-hidden rounded-2xl border">
      {transfers.map((transfer) => (
        <TransferRow
          key={transfer.id}
          transfer={transfer}
          from={byId.get(transfer.fromId)}
          to={byId.get(transfer.toId)}
          me={me}
        />
      ))}
    </ul>
  )
}

function TransferRow(props: {
  transfer: ManaPayTxn
  from: DisplayUser | undefined
  to: DisplayUser | undefined
  me?: string
}) {
  const { transfer, from, to, me } = props
  if (!from || !to) {
    return (
      <li aria-hidden className="flex motion-shimmer items-center gap-4 px-4 py-4">
        <div className="bg-ink-200 h-10 w-10 rounded-full" />
        <div className="flex-1 space-y-2">
          <div className="bg-ink-200 h-4 w-32 rounded-sm" />
          <div className="bg-ink-200 h-3 w-20 rounded-sm" />
        </div>
      </li>
    )
  }
  const fine = transfer.amount < 0
  const sent = me !== undefined && transfer.fromId === me
  // From the Member's side: what it did to their Balance.
  const change = me === undefined ? undefined : (sent ? -1 : 1) * transfer.amount
  const other = me === undefined ? from : sent ? to : from
  return (
    <li className="flex items-start gap-4 px-4 py-4">
      <div className="relative shrink-0">
        <UserHovercard userId={other.id}>
          <Avatar avatarUrl={other.avatarUrl} username={other.username} size="md" />
        </UserHovercard>
        {change !== undefined && (
          <span
            aria-hidden
            className="border-canvas-0 bg-ink-100 text-ink-700 absolute -bottom-1 -right-1 flex h-5 w-5 items-center justify-center rounded-full border-2"
          >
            {change < 0 ? (
              <ArrowUpIcon className="h-3 w-3" />
            ) : (
              <ArrowDownIcon className="h-3 w-3" />
            )}
          </span>
        )}
      </div>
      <div className="flex min-w-0 flex-1 flex-col gap-0.5">
        <p className="flex flex-wrap items-center gap-x-1.5">
          <UserLink user={from} className="font-semibold" />
          <span className="text-ink-600">{fine ? 'fined' : 'sent'}</span>
          <UserLink user={to} className="font-semibold" />
          {!fine && me === undefined && (
            <span className="text-ink-600">{formatMoney(transfer.amount)}</span>
          )}
        </p>
        <span className="text-ink-600 text-xs">
          <RelativeTimestamp time={transfer.createdTime} />
        </span>
        {transfer.data.message && (
          <div className="text-ink-700 mt-1.5 text-sm leading-relaxed">
            <Linkify text={transfer.data.message} />
          </div>
        )}
      </div>
      {change !== undefined && (
        <div className="text-ink-1000 shrink-0 text-right font-semibold tabular-nums">
          {formatMoneyChange(change)}
        </div>
      )}
    </li>
  )
}

export const PaymentsModal = (props: {
  fromUser: User
  toUser?: DisplayUser
  show: boolean
  setShow: (show: boolean) => void
  defaultMessage?: string
  defaultAmount?: number
  groupId?: string
  onSuccess?: (amount: number) => void
}) => {
  const {
    fromUser,
    groupId,
    defaultMessage = '',
    defaultAmount = 10,
    onSuccess,
    toUser,
    setShow,
    show,
  } = props
  const [amount, setAmount] = useState<number | undefined>(defaultAmount)
  const [message, setMessage] = useState(defaultMessage)
  const fieldId = useId()
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState('')
  const [toUsers, setToUsers] = useState<DisplayUser[]>([])
  const [removedToUser, setRemovedToUser] = useState(false)
  const { canSend, message: cannotSendMessage } = useCanSendMana(fromUser)
  const isAdmin = fromUser.role === 'admin'

  useEffect(() => {
    if (toUser) setToUsers([toUser])
  }, [toUser])
  useEffect(() => setAmount(defaultAmount), [defaultAmount])
  useEffect(() => setMessage(defaultMessage), [defaultMessage])

  const total = (amount ?? 0) * toUsers.length
  const sufficient = total <= fromUser.balance
  const valid = amount != null && Number.isFinite(amount) && amount > 0 && (amount >= 10 || isAdmin)
  const canSubmit = canSend && valid && sufficient && toUsers.length > 0

  return (
    <Modal open={show} setOpen={setShow} size="sm" ariaLabel="Send mana">
      <Col className="bg-canvas-0 overflow-hidden rounded-xl shadow-xl">
        <div className="border-ink-200 border-b px-6 py-5">
          <h2 className="text-ink-1000 text-lg font-bold">Send mana</h2>
          <p className="text-ink-600 text-sm">Transfer mana to another member</p>
        </div>

        <Col className="gap-5 p-6">
          {!canSend && (
            <div
              role="alert"
              className="border-ink-200 text-error rounded-lg border px-4 py-3 text-sm"
            >
              {cannotSendMessage}
            </div>
          )}

          <Col className="gap-2">
            <div className="text-ink-700 text-sm font-semibold">Recipient</div>
            {toUser && !removedToUser ? (
              <div className="border-ink-200 bg-canvas-50 flex items-center justify-between rounded-lg border py-1 pl-4 pr-1">
                <Row className="items-center gap-3">
                  <Avatar avatarUrl={toUser.avatarUrl} username={toUser.username} size="sm" />
                  <span className="text-ink-900 font-semibold">@{toUser.username}</span>
                </Row>
                <button
                  type="button"
                  aria-label="Remove recipient"
                  onClick={() => {
                    setToUsers([])
                    setRemovedToUser(true)
                  }}
                  className="text-ink-600 hover:text-ink-900 hover:bg-ink-100 grid h-11 w-11 place-items-center rounded-full transition-colors"
                >
                  <XMarkIcon className="h-5 w-5" aria-hidden="true" />
                </button>
              </div>
            ) : (
              <SelectUsers
                setSelectedUsers={setToUsers}
                selectedUsers={toUsers}
                ignoreUserIds={[fromUser.id]}
              />
            )}
          </Col>

          <Col className="gap-2">
            <label htmlFor={`${fieldId}-amount`} className="text-ink-700 text-sm font-semibold">
              Mana per person
              {isAdmin && !!amount && amount < 10 && <ModActionTag admin className="ml-2" />}
            </label>
            <AmountInput
              id={`${fieldId}-amount`}
              ariaLabel="Mana per person"
              amount={amount}
              onChangeAmount={(value) => {
                setAmount(value)
                setError('')
              }}
              label={<TokenNumber hideAmount />}
              inputClassName="w-full text-lg!"
            />
            {!isAdmin && <p className="text-ink-600 text-sm">Minimum of Ṁ10 per person</p>}
            <div role="status" className="bg-canvas-50 rounded-lg px-3 py-2 text-sm tabular-nums">
              {valid && toUsers.length > 0 && (
                <p className="font-semibold">
                  {toUsers.length} {toUsers.length === 1 ? 'person' : 'people'} ×{' '}
                  {formatMoney(amount)} = {formatMoney(total)} total
                </p>
              )}
              {valid && toUsers.length && !sufficient ? (
                <p className="text-error">
                  Not enough mana. Your balance is {formatMoney(fromUser.balance)}.
                </p>
              ) : valid && toUsers.length > 0 ? (
                <p>Balance after sending {formatMoney(fromUser.balance - total)}</p>
              ) : (
                <p>Available balance {formatMoney(fromUser.balance)}</p>
              )}
            </div>
          </Col>

          <Col className="gap-2">
            <label htmlFor={`${fieldId}-message`} className="text-ink-700 text-sm font-semibold">
              Message <span className="text-ink-600 font-normal">(optional)</span>
            </label>
            <ExpandingInput
              id={`${fieldId}-message`}
              aria-describedby={`${fieldId}-audience`}
              value={message}
              onChange={(e) => setMessage(e.target.value)}
              placeholder="Add a note to your transfer…"
              className="min-h-[80px] w-full py-3! text-sm"
            />
            <p id={`${fieldId}-audience`} className="text-ink-600 text-sm">
              Club members can see this transfer and your message.
            </p>
          </Col>

          {error && (
            <div
              role="alert"
              className="border-ink-200 text-error rounded-lg border px-4 py-3 text-sm"
            >
              {error}
            </div>
          )}
        </Col>

        <div className="border-ink-200 flex items-center justify-between border-t px-6 py-4">
          <Button color="gray-white" className="min-h-11" onClick={() => setShow(false)}>
            Cancel
          </Button>
          <Button
            onClick={async () => {
              if (!canSubmit || loading) return
              setLoading(true)
              try {
                await api('managram', {
                  toIds: toUsers.map((user) => user.id),
                  amount,
                  message,
                  groupId,
                  token: 'M$',
                })
                setError('')
                setShow(false)
                onSuccess?.(total)
              } catch (e) {
                setError(e instanceof Error ? e.message : String(e))
                console.error(e)
              }
              setLoading(false)
            }}
            disabled={!canSubmit || loading}
            loading={loading}
            size="lg"
            className="min-h-11 min-w-[120px]"
          >
            {loading ? (
              'Sending…'
            ) : (
              <Row className="items-center gap-1">
                Send {total > 0 && <TokenNumber amount={total} />}
              </Row>
            )}
          </Button>
        </div>
      </Col>
    </Modal>
  )
}

/** A QR code, and its link, that opens Send with this Member as the recipient. */
const QRModal = (props: { show: boolean; setShow: (show: boolean) => void; user: DisplayUser }) => {
  const { show, setShow, user } = props

  const [amount, setAmount] = useState<number | undefined>(10)
  const [message, setMessage] = useState('')

  const url =
    instanceUrl(`/send-mana?to=${encodeURIComponent(user.username)}&a=${amount ?? 10}`) +
    (message && `&msg=${encodeURIComponent(message)}`)

  return (
    <Modal open={show} setOpen={setShow} size="sm" ariaLabel="Receive mana">
      <Col className="bg-canvas-0 overflow-hidden rounded-xl shadow-xl">
        <div className="border-ink-200 border-b px-6 py-5">
          <h2 className="text-ink-1000 text-lg font-bold">Receive mana</h2>
          <p className="text-ink-600 text-sm">
            A member who scans this code can send you {formatMoney(amount ?? 10)}. They can change
            the amount before sending.
          </p>
        </div>

        <Col className="gap-5 p-6">
          <div className="flex justify-center">
            <QRCode
              url={url}
              label="QR code that opens Send mana to you"
              width={220}
              height={220}
              className="rounded-lg"
            />
          </div>

          <CopyLinkRow url={url} eventTrackingName="copy managram page" linkBoxClassName="w-full" />

          <details className="group">
            <summary className="text-ink-700 hover:text-ink-900 flex min-h-11 cursor-pointer items-center text-sm font-semibold transition-colors">
              Amount and message
            </summary>
            <Col className="mt-4 gap-4">
              <Col className="gap-2">
                <label htmlFor="default-amount" className="text-ink-700 text-sm font-semibold">
                  Amount
                </label>
                <AmountInput
                  id="default-amount"
                  amount={amount}
                  onChangeAmount={setAmount}
                  placeholder="10"
                  label={<TokenNumber hideAmount />}
                />
              </Col>
              <Col className="gap-2">
                <label htmlFor="default-message" className="text-ink-700 text-sm font-semibold">
                  Message
                </label>
                <ExpandingInput
                  id="default-message"
                  placeholder="What this transfer is for (e.g. tacos)"
                  className="min-h-[60px] w-full py-3! text-sm"
                  value={message}
                  onChange={(e) => setMessage(e.target.value)}
                />
              </Col>
            </Col>
          </details>
        </Col>
      </Col>
    </Modal>
  )
}
