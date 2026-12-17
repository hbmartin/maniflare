import { useId, useState, type FormEvent } from 'react'

import { DEFAULT_AVATAR_URL } from 'common/user'
import { Button } from 'web/components/buttons/button'
import { ExpandingInput } from 'web/components/widgets/expanding-input'
import { TextField } from 'web/components/widgets/text-field'
import { api } from 'web/lib/api/api'
import { MemberSection, type MemberInfo } from './member-details'

// A site-relative image is a profile picture the club gave, not a custom URL.
const customAvatar = (url?: string) => (url?.startsWith('/') ? '' : (url ?? ''))

type Fields = {
  username: string
  avatarUrl: string
  bio: string
  website: string
  twitterHandle: string
}

const fieldsOf = (user: MemberInfo['user']): Fields => ({
  username: user.username,
  avatarUrl: customAvatar(user.avatarUrl),
  bio: user.bio ?? '',
  website: user.website ?? '',
  twitterHandle: user.twitterHandle ?? '',
})

/**
 * The Member's profile, as an Admin may correct it: username, photo, bio and
 * links. A field the Admin hasn't touched shows, and keeps, the latest
 * record: the Member may have changed it since the page loaded.
 */
export function MemberProfileForm(props: { info: MemberInfo; onChange: () => Promise<void> }) {
  const { info, onChange } = props
  const { user } = info
  // The record the form compares with: the page's latest, or what this form
  // just saved until the page has read it back.
  const [base, setBase] = useState(user)
  const [seenUser, setSeenUser] = useState(user)
  if (user !== seenUser) {
    setSeenUser(user)
    setBase(user)
  }
  const saved = fieldsOf(base)
  // Only the fields the Admin has typed in.
  const [edits, setEdits] = useState<Partial<Fields>>({})
  const fields: Fields = { ...saved, ...edits }
  const [resetAvatar, setResetAvatar] = useState(false)
  const [busy, setBusy] = useState(false)
  const [result, setResult] = useState<{ ok: boolean; text: string }>()
  const bioId = useId()

  const set = (key: keyof Fields) => (value: string) =>
    setEdits((prev) => ({ ...prev, [key]: value }))

  const submit = async (e: FormEvent) => {
    e.preventDefault()
    if (busy) return
    // Only what the Admin changed, so every other field keeps the server's value.
    const changed = Object.fromEntries(
      (Object.keys(edits) as (keyof Fields)[])
        .filter((key) => edits[key] !== saved[key] || (key === 'avatarUrl' && resetAvatar))
        .map((key) => [key, edits[key]])
    )
    if (!Object.keys(changed).length) {
      setResult({ ok: true, text: 'Nothing to save: no field changed.' })
      return
    }
    setBusy(true)
    setResult(undefined)
    try {
      const updated = await api('me/update', { userId: user.id, ...changed })
      // As the server saved them: a username comes back cleaned.
      setBase(updated)
      setEdits({})
      setResult({ ok: true, text: 'Profile updated.' })
      setResetAvatar(false)
    } catch (e) {
      setResult({ ok: false, text: e instanceof Error ? e.message : 'The profile didn’t save.' })
      return
    } finally {
      setBusy(false)
    }
    // The page reads the Member again, and says so itself if it can't.
    await onChange()
  }

  const avatarPlaceholder =
    resetAvatar || user.avatarUrl === DEFAULT_AVATAR_URL ? 'Default avatar' : 'Current image'

  return (
    <MemberSection title="Profile">
      <form onSubmit={submit} className="flex max-w-md flex-col gap-4">
        <TextField label="Username" value={fields.username} onChange={set('username')} />
        <div className="flex items-end gap-2">
          <TextField
            label="Custom avatar URL"
            type="url"
            value={fields.avatarUrl}
            onChange={set('avatarUrl')}
            placeholder={avatarPlaceholder}
            className="min-w-0 flex-1"
          />
          <Button
            color="gray-outline"
            className="min-h-11"
            disabled={busy}
            onClick={() => {
              setResetAvatar(true)
              setEdits((prev) => ({ ...prev, avatarUrl: '' }))
            }}
          >
            Use default
          </Button>
        </div>
        <div className="flex flex-col gap-1.5">
          <label htmlFor={bioId} className="text-ink-900 text-sm font-medium">
            Bio
          </label>
          <ExpandingInput
            id={bioId}
            value={fields.bio}
            onChange={(e) => set('bio')(e.target.value)}
            placeholder="e.g. Moved to @NewHandle"
            rows={3}
            className="w-full"
            aria-describedby={`${bioId}-helper`}
          />
          <p id={`${bioId}-helper`} className="text-ink-600 text-sm">
            @mentions and https:// links become links on the profile.
          </p>
        </div>
        <TextField
          label="Website"
          value={fields.website}
          onChange={set('website')}
          placeholder="example.com"
        />
        <TextField
          label="Twitter / X handle"
          value={fields.twitterHandle}
          onChange={set('twitterHandle')}
          placeholder="username, without the @"
        />
        <div>
          <Button type="submit" loading={busy}>
            Update profile
          </Button>
        </div>
        {result && (
          <p
            role={result.ok ? 'status' : 'alert'}
            className={result.ok ? 'text-ink-700' : 'text-red-700 dark:text-red-400'}
          >
            {result.text}
          </p>
        )}
      </form>
    </MemberSection>
  )
}
