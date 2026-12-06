import {
  canLogABTestExposure,
  getDeterministicABTestVariant,
} from 'common/ab-test'
import { track } from 'web/lib/service/analytics'
import { useEffectCheckEquality } from './use-effect-check-equality'
import { useState } from 'react'
import { getSignedInUserId } from 'web/lib/auth/signed-in-user'

const AB_TEST_CACHE: Record<string, boolean> = {}

export type ABTestAssignment<T extends string> = {
  assignmentId: string
  assignmentUnit: 'user' | 'device'
  variant: T
}

/** Whether an assignment is for the User this page is signed in as. */
export const isABTestAssignmentCurrent = (assignmentKey?: string) => {
  if (!assignmentKey) return true
  const userId = getSignedInUserId()
  return userId
    ? assignmentKey === `user:${userId}`
    : assignmentKey.startsWith('device:')
}

type ABTestOptions<T extends string> = {
  isReady?: boolean
  userId?: string
  forcedVariant?: T
  trackingProperties?: Record<string, unknown>
}

export const useABTestAssignment = <T extends string>(
  testName: string,
  variants: readonly T[],
  options?: ABTestOptions<T>
) => {
  const [assignment, setAssignment] = useState<
    ABTestAssignment<T> | undefined
  >()
  const isReady = options?.isReady ?? true

  useEffectCheckEquality(() => {
    if (!isReady) return
    const assignmentUnit = options?.userId ? 'user' : 'device'
    // Only signed-in users are assigned; there's no anonymous device id.
    const assignmentId = options?.userId
    if (!assignmentId) return
    const variant = getDeterministicABTestVariant(
      testName,
      `${assignmentUnit}:${assignmentId}`,
      variants,
      options?.forcedVariant
    )

    setAssignment({ assignmentId, assignmentUnit, variant })

    // track() attributes the exposure to the signed-in User, who may not be
    // known yet. Skip without caching then, so a later run logs it.
    if (
      !canLogABTestExposure(assignmentUnit, assignmentId, getSignedInUserId())
    )
      return

    // Only track once per assignment unit per browser session. If somebody
    // signs into a different account without reloading, that is a new unit.
    const cacheKey = `${testName}:${assignmentUnit}:${assignmentId}`
    if (!AB_TEST_CACHE[cacheKey]) {
      AB_TEST_CACHE[cacheKey] = true
      track(testName, {
        ...options?.trackingProperties,
        variant,
        assignmentUnit,
        forced: options?.forcedVariant !== undefined,
      })
    }
  }, [testName, variants, options, isReady])

  if (!isReady || !assignment) return undefined
  if (options?.userId) {
    return assignment.assignmentUnit === 'user' &&
      assignment.assignmentId === options.userId
      ? assignment
      : undefined
  }
  return assignment.assignmentUnit === 'device' ? assignment : undefined
}

export const useABTest = <T extends string>(
  testName: string,
  variants: readonly T[],
  options?: ABTestOptions<T>
) => useABTestAssignment(testName, variants, options)?.variant
