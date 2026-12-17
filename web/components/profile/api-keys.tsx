import { ClipboardDocumentIcon, TrashIcon } from '@heroicons/react/20/solid'
import { useEffect, useState } from 'react'
import toast from 'react-hot-toast'

import { Button } from 'web/components/buttons/button'
import { ConfirmationButton } from 'web/components/buttons/confirmation-button'
import { Col } from 'web/components/layout/col'
import { Row } from 'web/components/layout/row'
import { DateTime } from 'web/components/widgets/date-time'
import { Input } from 'web/components/widgets/input'
import { TextField } from 'web/components/widgets/text-field'
import { Title } from 'web/components/widgets/title'
import { createApiKey, deleteApiKey, listApiKeys, type ApiKeySummary } from 'web/lib/auth/client'
import { copyToClipboard } from 'web/lib/util/copy'

/**
 * The signed-in User's API keys: each made here is shown once, to copy, and
 * any can be deleted, which stops what uses it at once.
 */
export function ApiKeys() {
  const [keys, setKeys] = useState<ApiKeySummary[] | undefined>()
  const [name, setName] = useState('')
  const [made, setMade] = useState<string | undefined>()
  const [busy, setBusy] = useState(false)

  const load = () =>
    listApiKeys()
      .then(setKeys)
      .catch((e) => toast.error(e instanceof Error ? e.message : String(e)))
  useEffect(() => {
    load()
  }, [])

  const make = async () => {
    setBusy(true)
    try {
      const created = await createApiKey(name.trim() || 'API key')
      setMade(created.key)
      setName('')
      await load()
    } catch (e) {
      toast.error(e instanceof Error ? e.message : String(e))
    } finally {
      setBusy(false)
    }
  }

  return (
    <Col className="gap-3">
      {made && <NewKey apiKey={made} onDone={() => setMade(undefined)} />}
      {keys?.map((key) => (
        <ApiKeyRow
          key={key.id}
          apiKey={key}
          onDelete={async () => {
            await deleteApiKey(key.id)
            await load()
          }}
        />
      ))}
      <form
        onSubmit={(e) => {
          e.preventDefault()
          void make()
        }}
      >
        <TextField
          label="Name for a new API key"
          placeholder="Name for a new key"
          value={name}
          maxLength={32}
          onChange={setName}
          className="w-full sm:w-96"
          action={{ label: 'Make a key', loading: busy }}
        />
      </form>
    </Col>
  )
}

function NewKey(props: { apiKey: string; onDone: () => void }) {
  const { apiKey, onDone } = props
  return (
    <Col className="bg-canvas-50 gap-2 rounded-sm p-3">
      <div className="text-sm">Copy your new key now: it won&apos;t be shown again.</div>
      <Row className="items-stretch gap-3">
        <Input
          aria-label="New API key"
          type="text"
          value={apiKey}
          readOnly
          className="w-full font-mono"
        />
        <Button
          color="indigo"
          aria-label="Copy API key"
          onClick={async () => {
            try {
              if (navigator.clipboard) await navigator.clipboard.writeText(apiKey)
              // Outside a secure context, as over http to a LAN address,
              // there is no navigator.clipboard: copy a selected textarea.
              else if (copyToClipboard(apiKey) !== true) throw new Error('Not copied')
              toast.success('Copied to clipboard')
            } catch {
              toast.error('Clipboard unavailable. Select the key to copy it manually.')
            }
          }}
        >
          <ClipboardDocumentIcon className="h-5 w-5" aria-hidden />
        </Button>
        <Button color="gray-white" onClick={onDone}>
          Done
        </Button>
      </Row>
    </Col>
  )
}

function ApiKeyRow(props: { apiKey: ApiKeySummary; onDelete: () => Promise<void> }) {
  const { apiKey, onDelete } = props
  return (
    <Row className="items-center gap-3">
      <span className="font-mono">{apiKey.start ?? ''}…</span>
      <span>{apiKey.name ?? 'API key'}</span>
      <span className="text-ink-500 text-sm">
        made <DateTime time={Date.parse(apiKey.createdAt)} focusable />
        {apiKey.lastRequest && (
          <>
            , last used <DateTime time={Date.parse(apiKey.lastRequest)} focusable />
          </>
        )}
      </span>
      <ConfirmationButton
        openModalBtn={{
          className: 'p-2',
          label: '',
          ariaLabel: `Delete the key ${apiKey.name ?? ''}`.trim(),
          icon: <TrashIcon className="h-5 w-5" />,
          color: 'red',
        }}
        submitBtn={{ label: 'Delete key', color: 'red' }}
        onSubmitWithSuccess={async () => {
          try {
            await onDelete()
            return true
          } catch (e) {
            toast.error(e instanceof Error ? e.message : String(e))
            return false
          }
        }}
      >
        <Col>
          <Title>Delete this key?</Title>
          <div>Anything using it stops working at once.</div>
        </Col>
      </ConfirmationButton>
    </Row>
  )
}
