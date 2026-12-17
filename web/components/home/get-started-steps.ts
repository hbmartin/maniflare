import type { HomeSummary } from 'common/home'
import { DEFAULT_AVATAR_URL, type User } from 'common/user'

// The Get started checklist's steps (decision Q22), in order. A step the
// Member can't take (a ban blocks it, or the Invitation policy doesn't let
// them invite) isn't there.

export type StepKey = 'bet' | 'comment' | 'create' | 'photo' | 'invite'
export type Step = { key: StepKey; done: boolean }

export const hasPhoto = (user: Pick<User, 'avatarUrl'>) =>
  !!user.avatarUrl && user.avatarUrl !== DEFAULT_AVATAR_URL

export function checklistSteps(checklist: HomeSummary['checklist'], photo: boolean): Step[] {
  const { bet, comment, create, invite } = checklist
  const steps: { key: StepKey; done: boolean | null }[] = [
    { key: 'bet', done: bet },
    { key: 'comment', done: comment },
    { key: 'create', done: create },
    { key: 'photo', done: photo },
    { key: 'invite', done: invite },
  ]
  return steps.flatMap(({ key, done }) => (done === null ? [] : [{ key, done }]))
}
