import { useId, useState, type ReactNode } from 'react'

import { Button, type ColorType } from 'web/components/buttons/button'
import { Modal } from 'web/components/layout/modal'

/**
 * The red-bordered section at the bottom of an Admin page, for what can't be
 * taken back lightly. Each action in it asks first (`DangerAction`).
 */
export function DangerZone(props: { description?: string; children: ReactNode }) {
  const id = useId()
  return (
    <section
      aria-labelledby={id}
      className="rounded-lg border-2 border-red-600 px-4 dark:border-red-400"
    >
      <h2 id={id} className="pt-4 text-lg font-bold leading-snug text-red-700 dark:text-red-400">
        Danger zone
      </h2>
      {props.description && <p className="text-ink-700 pt-1">{props.description}</p>}
      <div className="divide-ink-200 divide-y">{props.children}</div>
    </section>
  )
}

/**
 * One action in the Danger zone: what it does now, and a button that asks
 * before doing it. `status` reports how the last try went.
 */
export function DangerAction(props: {
  title: string
  description: ReactNode
  /** The button's words, and the confirm button's. */
  action: string
  /** The question the confirmation asks, and what it says will happen. */
  confirm: { title: string; body: ReactNode }
  onConfirm: () => Promise<void>
  /** A reversing action (turning something back on) is grey, not red. */
  color?: Extract<ColorType, 'red' | 'gray-outline'>
  disabled?: boolean
  status?: ReactNode
}) {
  const { title, description, action, confirm, onConfirm, color = 'red', disabled, status } = props
  const [open, setOpen] = useState(false)
  const [busy, setBusy] = useState(false)

  const run = async () => {
    setBusy(true)
    try {
      await onConfirm()
    } finally {
      setBusy(false)
      setOpen(false)
    }
  }

  return (
    <div className="flex flex-wrap items-center justify-between gap-3 py-4">
      <div className="min-w-0 flex-1 basis-64">
        <h3 className="font-semibold">{title}</h3>
        <div className="text-ink-700">{description}</div>
        {status && (
          <p role="status" className="text-ink-700 pt-1 text-sm">
            {status}
          </p>
        )}
      </div>
      <Button color={color} disabled={disabled || busy} onClick={() => setOpen(true)}>
        {action}
      </Button>
      <ConfirmDialog
        open={open}
        setOpen={(next) => !busy && setOpen(next)}
        title={confirm.title}
        action={action}
        color={color === 'red' ? 'red' : 'indigo'}
        busy={busy}
        onConfirm={run}
      >
        {confirm.body}
      </ConfirmDialog>
    </div>
  )
}

/** A question before an action: Cancel, or the action itself. */
export function ConfirmDialog(props: {
  open: boolean
  setOpen: (open: boolean) => void
  title: string
  action: string
  color?: Extract<ColorType, 'red' | 'indigo'>
  busy?: boolean
  onConfirm: () => void
  children?: ReactNode
}) {
  const { open, setOpen, title, action, color = 'red', busy, onConfirm, children } = props
  return (
    <Modal open={open} setOpen={setOpen} size="sm" ariaLabel={title}>
      <div className="bg-canvas-0 flex flex-col gap-4 rounded-md px-6 py-6">
        <h2 className="text-lg font-bold leading-snug">{title}</h2>
        {children && <div className="text-ink-700">{children}</div>}
        <div className="flex flex-wrap justify-end gap-3">
          <Button color="gray-outline" disabled={busy} onClick={() => setOpen(false)}>
            Cancel
          </Button>
          <Button color={color} loading={busy} onClick={onConfirm}>
            {action}
          </Button>
        </div>
      </div>
    </Modal>
  )
}
