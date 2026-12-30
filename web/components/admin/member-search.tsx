import { MagnifyingGlassIcon } from '@heroicons/react/20/solid'
import Link from 'next/link'
import { useEffect, useState } from 'react'

import type { FullUser } from 'common/api/user-types'
import { Avatar } from 'web/components/widgets/avatar'
import { TextField } from 'web/components/widgets/text-field'
import { useAsyncData } from 'web/hooks/use-async-data'
import { api } from 'web/lib/api/api'

type MemberResult = Pick<FullUser, 'id' | 'username' | 'name' | 'avatarUrl' | 'role'> & {
  /** The email the search matched, for an email search. */
  matchedEmail?: string
}

const SEARCH_DELAY_MS = 250

/**
 * Finds a Member by username, or by email when the search has an @ in it.
 * Each result links to the Member's page, or with `onPick`, picks them.
 */
export function MemberSearch(props: { label?: string; onPick?: (member: MemberResult) => void }) {
  const { label = 'Find a member', onPick } = props
  const [query, setQuery] = useState('')
  const term = useDebounced(query.trim(), SEARCH_DELAY_MS)
  const results = useAsyncData(term.length > 1 ? term : undefined, findMembers)
  const searching = term.length > 1 && (results === null || term !== query.trim())

  return (
    <div className="flex max-w-md flex-col gap-3">
      <TextField
        type="search"
        label={label}
        icon={MagnifyingGlassIcon}
        value={query}
        onChange={setQuery}
        placeholder="Username or email"
        helper="Search by username, or by email with an @."
        autoComplete="off"
      />
      {term.length > 1 && (
        <div aria-live="polite">
          {searching && !results ? (
            <p className="text-ink-600 text-sm">Searching…</p>
          ) : results && results.length === 0 ? (
            <p className="text-ink-700">
              No member matches “{term}”. Check the spelling, or search by their email.
            </p>
          ) : (
            <ul className="divide-ink-200 border-ink-200 divide-y rounded-lg border">
              {results?.map((member) => (
                <li key={member.id}>
                  {onPick ? (
                    <button
                      type="button"
                      className={RESULT_CLASS}
                      onClick={() => {
                        onPick(member)
                        setQuery('')
                      }}
                    >
                      <MemberResultRow member={member} />
                    </button>
                  ) : (
                    <Link href={`/admin/members/${member.id}`} className={RESULT_CLASS}>
                      <MemberResultRow member={member} />
                    </Link>
                  )}
                </li>
              ))}
            </ul>
          )}
        </div>
      )}
    </div>
  )
}

const RESULT_CLASS =
  'hover:bg-ink-100 flex min-h-11 w-full items-center gap-3 px-3 py-2 text-left first:rounded-t-lg last:rounded-b-lg'

function MemberResultRow(props: { member: MemberResult }) {
  const { member } = props
  return (
    <>
      {/* The name beside it says who: the link reads as the username. */}
      <span aria-hidden="true">
        <Avatar
          username={member.username}
          name={member.name}
          userId={member.id}
          avatarUrl={member.avatarUrl}
          size="sm"
          noLink
        />
      </span>
      <span className="min-w-0 flex-1">
        <span className="block font-medium">
          {member.username}
          {/* A space, so the link reads "alice Admin", not "aliceAdmin". */}
          {member.role && ' '}
          {member.role && (
            <span className="text-ink-600 ml-1 text-sm font-normal">
              {member.role === 'admin' ? 'Admin' : 'Mod'}
            </span>
          )}
        </span>
        {member.matchedEmail && (
          <span className="text-ink-600 block truncate text-sm">{member.matchedEmail}</span>
        )}
      </span>
    </>
  )
}

async function findMembers(term: string): Promise<MemberResult[]> {
  if (term.includes('@')) {
    const found = await api('admin-search-users-by-email', { email: term, limit: 10 })
    return found.map(({ user, matchedEmail }) => ({ ...user, matchedEmail }))
  }
  return api('search-users', { term, limit: 10, includeDeactivated: true })
}

/** `value`, once it has stopped changing for `delay` ms. */
function useDebounced(value: string, delay: number) {
  const [settled, setSettled] = useState(value)
  useEffect(() => {
    const timer = setTimeout(() => setSettled(value), delay)
    return () => clearTimeout(timer)
  }, [value, delay])
  return settled
}
