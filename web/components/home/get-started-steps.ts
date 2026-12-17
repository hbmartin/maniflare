import type { HomeSummary } from 'common/home'
import { DEFAULT_AVATAR_URL, type User } from 'common/user'

// The Get started checklist's steps (decision Q22), in order. The invite step
// is there only when the Invitation policy lets the Member invite.

export type StepKey = 'bet' | 'comment' | 'create' | 'photo' | 'invite'
export type Step = { key: StepKey; done: boolean }

export const hasPhoto = (user: Pick<User, 'avatarUrl'>) =>
  !!user.avatarUrl && user.avatarUrl !== DEFAULT_AVATAR_URL

export function checklistSteps(checklist: HomeSummary['checklist'], photo: boolean): Step[] {
  const steps: Step[] = [
    { key: 'bet', done: checklist.bet },
    { key: 'comment', done: checklist.comment },
    { key: 'create', done: checklist.create },
    { key: 'photo', done: photo },
  ]
  if (checklist.invite !== null) steps.push({ key: 'invite', done: checklist.invite })
  return steps
}
