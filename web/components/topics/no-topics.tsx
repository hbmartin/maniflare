import { PlusIcon } from '@heroicons/react/24/outline'
import clsx from 'clsx'
import dynamic from 'next/dynamic'
import { useRouter } from 'next/router'
import { useState } from 'react'

import { groupPath, type Group } from 'common/group'
import { useAPIGetter } from 'web/hooks/use-api-getter'
import { useUser } from 'web/hooks/use-user'

// What the Club shows before anyone has made a topic (GLOSSARY.md: a named
// collection of markets Members can follow). Any Member can make one.

const CreateTopicModal = dynamic(
  () => import('web/components/topics/create-topic-modal').then((m) => m.CreateTopicModal),
  { ssr: false }
)

const ANY_TOPIC = { term: '', limit: 1, type: 'lite' } as const

/** Whether the Club has a topic yet: undefined until known. */
export function useClubHasTopics() {
  const { data } = useAPIGetter('search-groups', ANY_TOPIC, undefined, 'club-has-topics')
  return data ? data.lite.length > 0 : undefined
}

/** A "Create one" button and the form it opens. */
function CreateTopicButton(props: {
  label: string
  className?: string
  onCreate?: (topic: Group) => void
}) {
  const { label, className, onCreate } = props
  const user = useUser()
  const [open, setOpen] = useState(false)
  if (!user || user.isBannedFromPosting) return null
  return (
    <>
      <button
        type="button"
        onClick={() => setOpen(true)}
        className={clsx('text-primary-700 font-semibold hover:underline', className)}
      >
        {label}
      </button>
      {open && (
        <CreateTopicModal
          user={user}
          open={open}
          setOpen={setOpen}
          onCreate={(topic) => {
            setOpen(false)
            onCreate?.(topic)
          }}
        />
      )}
    </>
  )
}

/**
 * "No topics yet · Create one": in place of a topic filter (a disabled
 * pill), or of a way to add topics.
 */
export function NoTopicsYet(props: {
  onCreate?: (topic: Group) => void
  asFilter?: boolean
  className?: string
}) {
  const { onCreate, asFilter, className } = props
  return (
    <span className={clsx('inline-flex flex-wrap items-center gap-x-2', className)}>
      {asFilter ? (
        <button
          type="button"
          disabled
          className="border-ink-200 text-ink-500 min-h-9 cursor-not-allowed rounded-full border px-3 text-sm"
        >
          No topics yet
        </button>
      ) : (
        <span className="text-ink-600">No topics yet</span>
      )}
      <span aria-hidden className="text-ink-400">
        ·
      </span>
      <CreateTopicButton label="Create one" className="min-h-11" onCreate={onCreate} />
    </span>
  )
}

/**
 * The topics directory with no topics: what a topic is, and how to make one.
 * A new topic opens its page.
 */
export function TopicsDirectoryEmpty() {
  const router = useRouter()
  return (
    <div className="bg-canvas-0 border-ink-200 flex flex-col items-center gap-3 border-y px-5 py-12 text-center sm:rounded-2xl sm:border">
      <h2 className="text-xl font-bold">No topics yet</h2>
      <p className="text-ink-600 max-w-md">
        A topic gathers related markets, like Sports or Family, so members can find them and follow
        what interests them. Any member can create one, then add markets to it.
      </p>
      <span className="inline-flex items-center gap-1">
        <PlusIcon className="text-primary-700 h-4 w-4" aria-hidden />
        <CreateTopicButton
          label="Create a topic"
          className="min-h-11"
          onCreate={(topic) => router.push(groupPath(topic.slug))}
        />
      </span>
    </div>
  )
}
