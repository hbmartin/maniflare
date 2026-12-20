import dynamic from 'next/dynamic'
import { useState } from 'react'

import type { HomeSummary, NeedsYou } from 'common/home'
import type { User } from 'common/user'
import {
  type HomeChoices,
  writeGetStartedDismissed,
  writeGetStartedFolded,
  writeNeedsYouOpen,
} from 'web/lib/home-cookies'
import { useNeedsYou } from 'web/hooks/use-needs-you'
import { NeedsYouSection } from './needs-you-section'
import { checklistSteps, hasPhoto } from './get-started-steps'
import { useHomeSummary } from './use-home-summary'

// The checklist is for new Members: its code loads only when it shows. It
// renders with the page, so the list below it doesn't move.
const GetStarted = dynamic(() => import('./get-started').then((m) => m.GetStarted))

/** Member updates below the market list. */
export function HomeSections(props: {
  user: User
  needsYou?: NeedsYou
  summary?: HomeSummary
  choices?: HomeChoices
}) {
  const { user, choices } = props
  const summary = useHomeSummary(user, props.summary)
  const needsYou = useNeedsYou(props.needsYou)
  const [dismissed, setDismissed] = useState(choices?.getStartedDismissed ?? false)
  const [folded, setFolded] = useState(choices?.getStartedFolded ?? true)
  const dismiss = () => {
    writeGetStartedDismissed(user.id)
    setDismissed(true)
  }
  const fold = (next: boolean) => {
    writeGetStartedFolded(user.id, next)
    setFolded(next)
  }
  const steps = summary && checklistSteps(summary.checklist, hasPhoto(user))
  const showChecklist = !dismissed && !!steps?.some((step) => !step.done)
  return (
    <div className="flex flex-col gap-2.5 px-4 pb-2.5 pt-2 sm:gap-4 sm:px-0 sm:pb-4 sm:pt-3">
      {needsYou && (
        <NeedsYouSection
          needsYou={needsYou}
          open={choices?.needsYouOpen ?? false}
          onOpen={(open) => writeNeedsYouOpen(user.id, open)}
        />
      )}
      {showChecklist && steps && (
        <GetStarted steps={steps} folded={folded} onFold={fold} onDismiss={dismiss} />
      )}
    </div>
  )
}
