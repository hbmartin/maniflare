import { createContext, ReactNode, useContext, useRef, useState } from 'react'

import { useEvent } from 'client-common/hooks/use-event'
import { useSafeLayoutEffect } from 'client-common/hooks/use-safe-layout-effect'
import { readAlreadyResolvedAnswer } from 'common/api/answer-resolution'
import { isMultiCpmm, type Contract, type resolution } from 'common/contract'
import { APIError, api } from 'web/lib/api/api'

export type ResolutionChoice = { outcome: resolution; percent?: number }
type ResolutionResult =
  | { status: 'submitted' }
  | {
      status: 'already-resolved' | 'conflict' | 'unavailable'
      recorded: ResolutionChoice | undefined
    }

const Session = createContext<ReturnType<typeof useResolutionSession> | undefined>(undefined)

export function IndependentResolutionSession(props: { contract?: Contract; children: ReactNode }) {
  const { contract, children } = props
  const session = useResolutionSession(contract)
  return <Session.Provider value={session}>{children}</Session.Provider>
}

export function useIndependentResolutionSession() {
  const session = useContext(Session)
  if (!session) throw new Error('The independent resolver needs a session')
  return session
}

function useResolutionSession(contract: Contract | undefined) {
  const market = contract && isMultiCpmm(contract) ? contract : undefined
  const id = market?.id
  const [choices, setChoices] = useState<Record<string, ResolutionChoice>>({})
  const [results, setResults] = useState<Record<string, ResolutionResult>>({})
  const [review, setReview] = useState(false)
  const [processing, setProcessing] = useState<string>()
  const [error, setError] = useState<string>()
  const run = useRef<symbol>(undefined)
  const getAnswer = useEvent((answerId: string) => market?.answers.find((a) => a.id === answerId))

  const discard = () => {
    run.current = undefined
    setChoices({})
    setResults({})
    setReview(false)
    setProcessing(undefined)
    setError(undefined)
  }

  useSafeLayoutEffect(() => {
    discard()
    return () => {
      run.current = undefined
    }
  }, [id])

  const select = (answerId: string, outcome: resolution) =>
    setChoices((prev) => ({
      ...prev,
      [answerId]: { outcome, percent: outcome === 'MKT' ? prev[answerId]?.percent : undefined },
    }))

  const remove = (answerId: string) =>
    setChoices((prev) => {
      const next = { ...prev }
      delete next[answerId]
      return next
    })

  const setPercent = (answerId: string, percent?: number) =>
    setChoices((prev) => ({ ...prev, [answerId]: { outcome: 'MKT', percent } }))

  const submit = async () => {
    if (!id || run.current) return
    const batch = Symbol()
    run.current = batch
    setError(undefined)

    const finish = (answerId: string, result: ResolutionResult) => {
      if (run.current === batch) setResults((prev) => ({ ...prev, [answerId]: result }))
    }

    try {
      for (const [answerId, choice] of Object.entries(choices)) {
        if (run.current !== batch) break
        if (results[answerId]) continue
        const answer = getAnswer(answerId)
        if (answer?.resolution || answer?.resolutionTime) {
          finish(answerId, compareAnswerResolution(choice, answer))
          continue
        }

        const { outcome, percent } = choice
        if (outcome === 'MKT' && (percent == null || percent < 0 || percent > 100)) {
          setError(`Enter a percentage from 0 to 100 for ${answer?.text ?? 'this answer'}.`)
          break
        }

        setProcessing(answerId)
        try {
          await api('market/:contractId/resolve', {
            contractId: id,
            outcome,
            answerId,
            probabilityInt: outcome === 'MKT' ? percent : undefined,
          })
          finish(answerId, { status: 'submitted' })
        } catch (cause) {
          if (run.current !== batch) break
          const recorded = cause instanceof APIError && readAlreadyResolvedAnswer(cause, answerId)
          if (recorded) {
            finish(answerId, compareAnswerResolution(choice, recorded))
            continue
          }
          const message = cause instanceof Error ? cause.message : String(cause)
          setError(
            /could not serialize access|serialize access due to read\/write dependencies/i.test(
              message
            )
              ? 'The server is busy. Please try resolving again in a moment.'
              : cause instanceof APIError
                ? `Error resolving answer: ${message}`
                : 'Error resolving answer. Try again.'
          )
          break
        }
      }
    } finally {
      if (run.current === batch) {
        run.current = undefined
        setProcessing(undefined)
      }
    }
  }

  return {
    choices,
    results,
    review,
    setReview,
    processing,
    error,
    select,
    remove,
    setPercent,
    submit,
    discard,
  }
}

export function compareAnswerResolution(
  choice: ResolutionChoice,
  answer: { resolution?: resolution; resolutionProbability?: number }
): ResolutionResult {
  const { resolution: outcome, resolutionProbability } = answer
  const percent =
    outcome === 'MKT' && resolutionProbability != null ? resolutionProbability * 100 : undefined
  const unavailable = !outcome || (outcome === 'MKT' && choice.outcome === 'MKT' && percent == null)
  const matches =
    outcome === choice.outcome &&
    (outcome !== 'MKT' ||
      (choice.percent != null && choice.percent / 100 === resolutionProbability))
  return {
    status: unavailable ? 'unavailable' : matches ? 'already-resolved' : 'conflict',
    recorded: outcome ? { outcome, percent } : undefined,
  }
}
