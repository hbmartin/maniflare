import { useId } from 'react'
import Link from 'next/link'

/**
 * The way on from a page that didn't work, on the 404 and the 500: a market
 * search, then Markets and My bets. A plain form, so it works before the
 * page's script loads, or without it.
 */
export function FindYourWay() {
  const searchId = useId()
  return (
    <>
      <form action="/" method="get" role="search" className="flex gap-2">
        <label htmlFor={searchId} className="sr-only">
          Search markets
        </label>
        <input
          id={searchId}
          name="q"
          type="search"
          placeholder="Search markets"
          className="border-ink-300 bg-canvas-0 focus:border-primary-500 focus:ring-primary-500 min-h-11 min-w-0 flex-1 rounded-md border px-3 py-2"
        />
        <button
          type="submit"
          className="bg-primary-solid hover:bg-primary-solid-hover min-h-11 rounded-md px-4 py-2 font-semibold text-on-primary"
        >
          Search
        </button>
      </form>
      <p className="text-ink-700">
        Or go to{' '}
        <Link href="/" className="text-primary-700 underline">
          Markets
        </Link>{' '}
        or{' '}
        <Link href="/me/bets" className="text-primary-700 underline">
          My bets
        </Link>
        .
      </p>
    </>
  )
}
