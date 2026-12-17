import { ChevronDownIcon } from '@heroicons/react/20/solid'
import dayjs from 'dayjs'
import { isEqual } from 'lodash'
import dynamic from 'next/dynamic'
import Router from 'next/router'
import { useQueryState } from 'nuqs'
import { useEffect, useRef, useState } from 'react'
import { toast } from 'react-hot-toast'
import { compareTwoStrings } from 'string-similarity'

import { useEvent } from 'client-common/hooks/use-event'
import { Contract, CreateableOutcomeType, MAX_DESCRIPTION_LENGTH } from 'common/contract'
import { MarketDraft } from 'common/drafts'
import { FREE_MARKET_USER_ID, getAnte } from 'common/economy'
import { User } from 'common/user'
import { formatMoney } from 'common/util/format'
import { PAGE_TITLE_CLASS } from 'web/components/layout/page-header'
import { useTextEditor } from 'web/components/widgets/editor'
import { useListGroupsBySlug } from 'web/hooks/use-groups'
import {
  removePersistentLocalState,
  usePersistentLocalState,
} from 'web/hooks/use-persistent-local-state'
import { api, APIError, searchContracts } from 'web/lib/api/api'
import { track } from 'web/lib/service/analytics'
import { validateContractForm, ValidationErrors } from 'web/lib/validation/contract-validation'
import { POLL_SEE_RESULTS_ANSWER } from '../answers/answer-constants'
import { ActionBar } from './action-bar'
import { AnswerFields, inputStyle } from './answer-fields'
import { ContextualEditorPanel, FormState } from './contextual-editor-panel'
import { CostSection } from './cost-section'
import { LinkedMarketField } from './linked-market-field'
import { MarketRules, MarketTopics, QuestionField } from './market-preview'
import { ProminentTypeSelector } from './prominent-type-selector'
import { QuestionTemplatePicker } from './question-template-picker'
import {
  canReplaceQuestion,
  firstBlank,
  formatWorkLost,
  hasBlank,
  hasFormatWork,
  lostSentence,
  type QuestionTemplate,
} from './question-templates'
import { getMarketType } from './create-contract-types'
import { canReplaceRules, hasRules } from './utils/rules'
import { formatDeadline } from './utils/format-deadline'
import { scrollToFirstError } from './utils/scroll-to-error'
import { getAnteAnswerCount } from './utils/get-ante-answer-count'
import {
  generateDateRangeAnswers,
  generateNumericRangeAnswers,
  getDateRangeEnd,
  getRangeMidpoints,
} from './utils/range-answers'
import {
  applyLinkedMarketCloseTime,
  applySuggestedCloseTime,
  getCloseTimeFields,
  getCreateMarketCloseParams,
  getLinkedCloseTimeDescription,
  selectLinkedMarket,
  hasManualCloseTime,
  restoreMarketDraft,
} from './utils/linked-market-state'

import { NewQuestionParams } from './contract-types'
export type { NewQuestionParams } from './contract-types'

// Each opens on a click, so each loads then, not with /create.
const DeadlineModal = dynamic(() => import('./deadline-modal').then((m) => m.DeadlineModal), {
  ssr: false,
})
const DraftsModal = dynamic(() => import('./drafts-modal').then((m) => m.DraftsModal), {
  ssr: false,
})
const PublishWithoutRulesModal = dynamic(
  () => import('./publish-without-rules').then((m) => m.PublishWithoutRulesModal),
  { ssr: false }
)
const SwitchFormatModal = dynamic(
  () => import('./switch-format-modal').then((m) => m.SwitchFormatModal),
  { ssr: false }
)

// The rules field's placeholder says why rules matter (Q25). A poll has no
// result to decide, so it asks for context instead.
const RULES_PLACEHOLDER =
  'Say how you’ll decide the result, and where you’ll check. Clear rules let members bet with confidence.'
const POLL_PLACEHOLDER = 'Give members context before they vote (optional)'

export function NewContractPanel(props: { creator: User; params?: NewQuestionParams }) {
  const { creator, params } = props

  const [initialFormState] = useState(() => initialState(params))
  const [formState, setFormState, ready] = usePersistentLocalState<FormState>(
    initialFormState,
    'new-contract-form'
  )
  const [isSubmitting, setIsSubmitting] = useState(false)
  const [submitError, setSubmitError] = useState<string>()
  const [isCloseDateModalOpen, setIsCloseDateModalOpen] = useState(false)
  const [draftId, setDraftId] = useQueryState('draft')
  const [showDraftsModal, setShowDraftsModal] = useState(false)
  const [isSavingDraft, setIsSavingDraft] = useState(false)
  const [deletingDraftId, setDeletingDraftId] = useState<number | null>(null)
  const [pendingDraft, setPendingDraft] = useState<MarketDraft>()
  const [drafts, setDrafts] = useState<MarketDraft[]>()
  const [loadDraftsError, setLoadDraftsError] = useState(false)
  const draftRequest = useRef<AbortController | undefined>(undefined)
  const [similarContracts, setSimilarContracts] = useState<Contract[]>([])
  const [dismissedSimilarContractTitles, setDismissedSimilarContractTitles] = useState<string[]>([])
  const [fieldErrors, setFieldErrors] = useState<ValidationErrors>({})
  const [pickedTemplate, setPickedTemplate] = useState<QuestionTemplate>()
  const [askWithoutRules, setAskWithoutRules] = useState(false)
  // A template waiting on "Switch and clear", when it would clear the Member's work.
  const [confirmTemplate, setConfirmTemplate] = useState<QuestionTemplate>()

  const descriptionEditor = useTextEditor({
    key: 'new-contract-description',
    size: 'md',
    max: MAX_DESCRIPTION_LENGTH,
    placeholder: RULES_PLACEHOLDER,
  })

  useEffect(() => {
    if (!descriptionEditor || isSubmitting) return
    const sync = () => {
      const description = descriptionEditor.getJSON()
      setFormState((prev) => ({ ...prev, description }))
      setFieldErrors((prev) => {
        if (!prev.description) return prev
        const next = { ...prev }
        delete next.description
        return next
      })
    }
    descriptionEditor.on('update', sync)
    return () => {
      descriptionEditor.off('update', sync)
    }
  }, [descriptionEditor, setFormState, isSubmitting])

  // A new template overrides local autosave. Wait until both stores are ready
  // so an old draft cannot subsequently overwrite this selection.
  const applyTemplate = useEvent(() => {
    if (!params?.rand || !descriptionEditor) return
    const next = initialState(params)
    setFormState(next)
    descriptionEditor.commands.setContent(next.description ?? '')
    setFieldErrors({})
  })
  useEffect(() => {
    if (ready && descriptionEditor) applyTemplate()
  }, [ready, params?.rand, descriptionEditor, applyTemplate])

  const groupsFromSlugs = useListGroupsBySlug(params?.groupSlugs)
  useEffect(() => {
    if (params?.rand && groupsFromSlugs?.length) {
      setFormState((prev) => ({ ...prev, selectedGroups: groupsFromSlugs }))
    }
  }, [params?.rand, groupsFromSlugs, setFormState])

  const updateField = (field: string, value: unknown) => {
    setFormState((prev) => {
      const next = { ...prev, [field]: value }
      if (field === 'max')
        next.midpoints = getRangeMidpoints(next.outcomeType, next.answers, next.max)
      return next
    })
    clearError(field)
    if (['min', 'max', 'minString', 'maxString'].includes(field)) clearError('range')
    if (field === 'liquidityTier') clearError('balance')
    if (field === 'pollType') clearError('maxSelections')
    setSubmitError(undefined)
  }

  const clearError = (key: string) => {
    if (!fieldErrors[key]) return
    setFieldErrors((prev) => {
      const next = { ...prev }
      delete next[key]
      return next
    })
  }

  const handleReset = () => {
    setFormState(initialState())
    setPickedTemplate(undefined)
    descriptionEditor?.commands.clearContent()
    setFieldErrors({})
    setSubmitError(undefined)
    closeDrafts()
    track('reset form v2')
  }

  const { question, outcomeType } = formState
  const poll = outcomeType === 'POLL'

  // useTextEditor sets the placeholder once. The extension reads its options
  // each time it draws, so change them and redraw.
  useEffect(() => {
    if (!descriptionEditor || descriptionEditor.isDestroyed) return
    const extension = descriptionEditor.extensionManager.extensions.find(
      (e) => e.name === 'placeholder'
    )
    if (!extension) return
    extension.options.placeholder = poll ? POLL_PLACEHOLDER : RULES_PLACEHOLDER
    descriptionEditor.view.dispatch(descriptionEditor.state.tr)
  }, [descriptionEditor, poll])

  const hasContents =
    !!question.trim() ||
    !!(descriptionEditor && !descriptionEditor.isEmpty) ||
    formState.answers.some((a) => a.trim())
  const dismissed = dismissedSimilarContractTitles.includes(question.toLowerCase().trim())
  useEffect(() => {
    setSimilarContracts([])
    // A template's blanks aren't a question to search for yet.
    if (!question.trim() || hasBlank(question) || dismissed) return
    let cancelled = false
    const timeout = setTimeout(() => {
      searchContracts({
        term: question,
        contractType: outcomeType ?? undefined,
        filter: 'open',
        limit: 10,
        sort: 'most-popular',
      })
        .then((contracts) => {
          if (!cancelled)
            setSimilarContracts(
              contracts.filter((c) => compareTwoStrings(c.question, question) > 0.25)
            )
        })
        .catch((error) => {
          if (!cancelled) console.error('Could not check for similar markets', error)
        })
    }, 500)
    return () => {
      cancelled = true
      clearTimeout(timeout)
    }
  }, [question, outcomeType, dismissed])

  const saveDraftToDb = async () => {
    if (!outcomeType || isSavingDraft) return
    if (!hasContents) {
      toast.error('Add a question, description or answers before saving.')
      return
    }
    setIsSavingDraft(true)
    try {
      const data = {
        ...formState,
        description: descriptionEditor?.getJSON() ?? formState.description,
        outcomeType,
        hasManuallyEditedCloseDate: hasManualCloseTime(formState),
        savedAt: Date.now(),
      }
      await api('save-market-draft', { data })
      toast.success('Draft saved')
      refreshOpenDrafts()
    } catch {
      toast.error('Couldn’t save this draft. Your edits are still here.')
    } finally {
      setIsSavingDraft(false)
    }
  }

  const loadDraftFromDb = (draft: MarketDraft) => {
    setFormState((prev) => restoreMarketDraft(prev, draft.data))
    setPickedTemplate(undefined)
    descriptionEditor?.commands.setContent(draft.data.description ?? '')
    setFieldErrors({})
    setSubmitError(undefined)
    dismissDrafts()
    toast.success('Draft opened')
  }
  const openDraft = useEvent((draft: MarketDraft) => {
    if (!hasContents) loadDraftFromDb(draft)
    else {
      setPendingDraft(draft)
      setShowDraftsModal(true)
    }
  })
  const dismissDrafts = () => {
    draftRequest.current?.abort()
    setShowDraftsModal(false)
    setPendingDraft(undefined)
  }
  const closeDrafts = () => {
    dismissDrafts()
    if (draftId) void setDraftId(null)
  }
  const loadDrafts = useEvent((linkedId: string | null, clearList: boolean) => {
    draftRequest.current?.abort()
    const controller = new AbortController()
    draftRequest.current = controller
    if (clearList) setDrafts(undefined)
    setLoadDraftsError(false)
    void api('get-market-drafts', {}, { signal: controller.signal, cache: 'no-store' }).then(
      (list) => {
        if (controller.signal.aborted) return
        setDrafts(list)
        if (!linkedId) return
        const found = list.find(({ id }) => String(id) === linkedId)
        if (found) openDraft(found)
        else toast.error('That draft is no longer available.')
        void setDraftId(null)
      },
      () => {
        if (controller.signal.aborted) return
        setLoadDraftsError(true)
        setShowDraftsModal(true)
      }
    )
    return () => controller.abort()
  })
  const openDraftsModal = () => {
    setShowDraftsModal(true)
    loadDrafts(ready && descriptionEditor ? draftId : null, true)
  }
  const refreshOpenDrafts = useEvent(() => {
    if (showDraftsModal) loadDrafts(draftId, false)
  })

  useEffect(() => {
    if (draftId && ready && descriptionEditor) return loadDrafts(draftId, true)
  }, [draftId, ready, descriptionEditor, loadDrafts])
  useEffect(() => () => draftRequest.current?.abort(), [])

  const deleteDraft = async (id: number) => {
    if (deletingDraftId !== null) return
    setDeletingDraftId(id)
    try {
      await api('delete-market-draft', { id })
    } catch (error) {
      // Already deleted, on another device or in another tab.
      if (!(error instanceof APIError && error.code === 404)) {
        toast.error('Couldn’t delete this draft. Try again.')
        return
      }
    } finally {
      setDeletingDraftId(null)
    }
    setDrafts((current) => current?.filter((draft) => draft.id !== id))
    toast.success('Draft deleted')
    refreshOpenDrafts()
  }

  // MULTI_NUMERIC and DATE: the non-empty ranges and their midpoints, which
  // are read from the range text (see utils/range-answers).
  const isRangeMarket =
    formState.outcomeType === 'MULTI_NUMERIC' || formState.outcomeType === 'DATE'
  const rangeIndexes = formState.answers
    .map((text, index) => ({ text, index }))
    .filter(({ text }) => text.trim().length > 0)
    .map(({ index }) => index)
  const rangeMidpoints = rangeIndexes.map((index) => formState.midpoints?.[index] ?? NaN)

  // Validate form
  const validate = () =>
    validateContractForm({
      ...formState,
      outcomeType: outcomeType ?? 'BINARY',
      ...(isRangeMarket ? { midpoints: rangeMidpoints } : {}),
    })

  const getSubmitButtonText = () => {
    return isFreeMarket ? `Create for free` : `Create for ${formatMoney(cost)}`
  }

  // Default the close time from the creator's range, unless they linked the
  // market or chose a close time themselves.
  const applyAutomaticCloseTime = useEvent(
    (question: string, closeTime: number, options: { preserveCloseTime?: boolean } = {}) => {
      if (applySuggestedCloseTime(formState, question, closeTime) === formState) return
      setFormState((prev) => {
        const next = applySuggestedCloseTime(prev, question, closeTime)
        if (next === prev || !options.preserveCloseTime) return next
        return { ...next, hasManuallyEditedCloseDate: true }
      })
    }
  )

  // Keep the displayed cost in sync with the named answers in the request.
  const numAnswers = getAnteAnswerCount(
    formState.answers,
    outcomeType === 'MULTIPLE_CHOICE' ? formState.addAnswersMode : undefined,
    formState.shouldAnswersSumToOne
  )
  const cost = getAnte(
    outcomeType ?? 'BINARY',
    numAnswers > 0 ? numAnswers : undefined,
    formState.liquidityTier
  )

  // Mirror the backend's FREE_MARKET_USER_ID exemption (create-market.ts):
  const isFreeMarket = creator.id === FREE_MARKET_USER_ID && cost <= 100

  // Ranges for a MULTI_NUMERIC or DATE market, split from the creator's range.
  const generateRangeAnswers = (shouldAnswersSumToOne: boolean) =>
    formState.outcomeType === 'DATE'
      ? generateDateRangeAnswers(
          formState.minString ?? '',
          formState.maxString ?? '',
          shouldAnswersSumToOne
        )
      : formState.min !== undefined && formState.max !== undefined
        ? generateNumericRangeAnswers(formState.min, formState.max, shouldAnswersSumToOne)
        : []

  // Set the ranges of a MULTI_NUMERIC or DATE market, with their midpoints.
  const setRangeAnswers = (answers: string[]) => {
    setFormState((prev) => ({
      ...prev,
      answers,
      answerProbs: undefined,
      midpoints: getRangeMidpoints(prev.outcomeType, answers, prev.max),
    }))
  }

  // Handle type change
  const handleTypeChange = (newType: CreateableOutcomeType, shouldSumToOne: boolean) => {
    const defaultShouldAnswersSumToOne = newType === 'DATE' ? false : shouldSumToOne

    setFormState((prev) => ({
      ...prev,
      outcomeType: newType,
      // The explicit Never option is only available for polls.
      neverCloses: newType === 'POLL' && prev.neverCloses,
      shouldAnswersSumToOne: defaultShouldAnswersSumToOne,
      // The answer list is rebuilt below, so any starting probabilities the
      // creator set no longer line up with it.
      answerProbs: undefined,
      // Keep answers only for types that use them
      answers:
        newType === 'MULTIPLE_CHOICE' || newType === 'POLL'
          ? prev.answers.length > 0
            ? prev.answers
            : ['', '']
          : [], // Numeric/date ranges come from the range the creator enters
      // Default to including "See results" for polls
      includeSeeResults: newType === 'POLL' ? true : prev.includeSeeResults,
      // Default poll type to 'single' for polls
      pollType: newType === 'POLL' ? 'single' : prev.pollType,
      maxSelections: newType === 'POLL' ? undefined : prev.maxSelections,
      // Set addAnswersMode to DISABLED by default for MC/Poll
      addAnswersMode: 'DISABLED',
      // Preserve numeric-specific fields for numeric types, clear for others
      min:
        newType === 'MULTI_NUMERIC' || newType === 'DATE' || newType === 'PSEUDO_NUMERIC'
          ? prev.min
          : undefined,
      max:
        newType === 'MULTI_NUMERIC' || newType === 'DATE' || newType === 'PSEUDO_NUMERIC'
          ? prev.max
          : undefined,
      minString:
        newType === 'MULTI_NUMERIC' || newType === 'DATE' || newType === 'PSEUDO_NUMERIC'
          ? prev.minString
          : '',
      maxString:
        newType === 'MULTI_NUMERIC' || newType === 'DATE' || newType === 'PSEUDO_NUMERIC'
          ? prev.maxString
          : '',
      unit: newType === 'MULTI_NUMERIC' ? prev.unit : undefined,
      midpoints: [],
    }))

    // Clear all field errors when switching market types
    setFieldErrors({})

    setSubmitError(undefined)
  }

  // Handle addAnswersMode change - ensure at least 2 answer slots when switching to DISABLED
  const handleAddAnswersModeChange = (newMode: 'DISABLED' | 'ONLY_CREATOR' | 'ANYONE') => {
    clearError('answers')
    clearError('answerProbs')
    setFormState((prev) => {
      // When switching to DISABLED, ensure at least 2 answer slots exist
      if (newMode === 'DISABLED' && prev.answers.length < 2) {
        const slotsNeeded = 2 - prev.answers.length
        const newAnswers = [...prev.answers, ...Array(slotsNeeded).fill('')]
        return {
          ...prev,
          addAnswersMode: newMode,
          answers: newAnswers,
          answerProbs: undefined,
        }
      }
      return { ...prev, addAnswersMode: newMode }
    })
  }

  // Handle submission. Without rules, a market asks first, unless the
  // Member has chosen to publish anyway.
  const handleSubmit = async (withoutRules = false) => {
    // Prevent double-submission
    if (isSubmitting) return

    // Validate at the instant of submission so an idle tab can't submit a past deadline.
    const { errors } = validate()
    if (!errors.question && hasBlank(formState.question))
      errors.question = 'Replace each ___ with your own words.'
    if (!isFreeMarket && cost > creator.balance)
      errors.balance = 'You need ' + formatMoney(cost - creator.balance) + ' more to publish.'
    if (Object.keys(errors).length) {
      // The deadline can pass while "Publish without rules?" is open: close
      // it, so the error and its field aren't left behind the dialog.
      setAskWithoutRules(false)
      setFieldErrors(errors)
      scrollToFirstError(errors)
      return
    }
    if (!withoutRules && !poll && descriptionEditor && !hasRules(descriptionEditor.getJSON())) {
      setAskWithoutRules(true)
      return
    }
    setAskWithoutRules(false)
    setSubmitError(undefined)

    // Clear any previous field errors
    setFieldErrors({})

    setIsSubmitting(true)

    try {
      // Build API payload - include ALL fields like original form
      const payload: any = {
        question: formState.question.trim(),
        outcomeType: formState.outcomeType,
        description: descriptionEditor?.getJSON() ?? formState.description ?? '',
        ...getCreateMarketCloseParams(formState),
        visibility: formState.visibility,
        groupIds: formState.selectedGroups.map((g) => g.id),
        liquidityTier: formState.liquidityTier,
        utcOffset: new Date().getTimezoneOffset(),
      }
      if (formState.linkedToContractId) {
        payload.linkedToContractId = formState.linkedToContractId
        payload.linkRelation = formState.linkRelation ?? 'related'
      }

      // Add type-specific fields
      if (formState.outcomeType === 'BINARY') {
        payload.initialProb = formState.probability || 50
      } else if (formState.outcomeType === 'MULTIPLE_CHOICE') {
        const filteredAnswers = formState.answers
          .map((text, index) => ({ text, index }))
          .filter(({ text }) => text.trim().length > 0)
        payload.answers = filteredAnswers.map(({ text }) => text)
        payload.shouldAnswersSumToOne = formState.shouldAnswersSumToOne
        payload.addAnswersMode = formState.addAnswersMode
        if (formState.answerProbs)
          payload.answerProbs = filteredAnswers.map(
            ({ index }) => formState.answerProbs?.[index] ?? 0
          )
      } else if (formState.outcomeType === 'POLL') {
        const pollAnswers = formState.answers.filter((a) => a.trim().length > 0)
        // Add "See results" option if enabled
        if (formState.includeSeeResults) {
          pollAnswers.push(POLL_SEE_RESULTS_ANSWER)
        }
        payload.answers = pollAnswers
        // Add poll type options
        if (formState.pollType && formState.pollType !== 'single') {
          payload.pollType = formState.pollType
        }
        if (formState.pollType === 'multi-select' && formState.maxSelections) {
          payload.maxSelections = formState.maxSelections
        }
      } else if (formState.outcomeType === 'PSEUDO_NUMERIC') {
        payload.min = formState.min
        payload.max = formState.max
        payload.initialValue = ((formState.min ?? 0) + (formState.max ?? 0)) / 2
      } else if (formState.outcomeType === 'MULTI_NUMERIC') {
        payload.answers = rangeIndexes.map((i) => formState.answers[i])
        payload.midpoints = rangeMidpoints
        payload.min = formState.min
        payload.max = formState.max
        payload.unit = formState.unit?.trim() ?? ''
        payload.shouldAnswersSumToOne = formState.shouldAnswersSumToOne
        payload.addAnswersMode = 'DISABLED' // Numeric markets don't allow adding answers
      } else if (formState.outcomeType === 'DATE') {
        payload.answers = rangeIndexes.map((i) => formState.answers[i])
        payload.midpoints = rangeMidpoints
        payload.shouldAnswersSumToOne = formState.shouldAnswersSumToOne
        payload.addAnswersMode = 'DISABLED' // Date markets don't allow adding answers
        payload.timezone = Intl.DateTimeFormat().resolvedOptions().timeZone
      }

      track('create market v2', {
        outcomeType: formState.outcomeType,
        hasDescription: !!formState.description,
        numAnswers: formState.answers.length,
        liquidityTier: formState.liquidityTier,
      })

      // Call API to create market
      const result = await api('market', payload)

      if (!result?.slug) {
        setSubmitError(
          'The request completed without a market link. Check My bets before trying again.'
        )
        setIsSubmitting(false)
        return
      }
      if (descriptionEditor && !descriptionEditor.isDestroyed)
        descriptionEditor.commands.clearContent()
      removePersistentLocalState('new-contract-form')
      removePersistentLocalState('text new-contract-description')
      const url = '/' + creator.username + '/' + result.slug
      toast.success(
        (poll ? 'Poll created' : 'Market created') +
          ' · ' +
          (isFreeMarket ? 'No charge' : formatMoney(cost) + ' paid')
      )
      // A completed purchase must never invite a second payment on a routing error.
      try {
        await Router.push(url)
      } catch {
        window.location.assign(url)
      }
    } catch (error) {
      setSubmitError(
        error instanceof Error
          ? error.message
          : 'Couldn’t create this market. Your edits are still here.'
      )
      setIsSubmitting(false)
    }
  }

  // A template fills what the Member hasn't written yet: the question, its
  // answer format and the rules. Their own words stay: a format change that
  // would clear answers, a range or a unit they wrote asks first.
  const pickTemplate = (template: QuestionTemplate) => {
    if (outcomeType !== template.outcomeType && hasFormatWork(formState, template.outcomeType)) {
      setConfirmTemplate(template)
      return
    }
    applyQuestionTemplate(template)
  }

  const applyQuestionTemplate = (template: QuestionTemplate) => {
    setConfirmTemplate(undefined)
    setPickedTemplate(template)
    if (outcomeType !== template.outcomeType)
      handleTypeChange(template.outcomeType, template.outcomeType !== 'DATE')
    const replaceQuestion = canReplaceQuestion(question)
    if (replaceQuestion) updateField('question', template.pattern)
    if (descriptionEditor && canReplaceRules(descriptionEditor.getJSON())) {
      descriptionEditor.commands.setContent(template.rules)
      const description = descriptionEditor.getJSON()
      setFormState((prev) => ({ ...prev, description }))
      clearError('description')
    }
    // Once the question shows the pattern, select its first blank to type over.
    requestAnimationFrame(() => {
      const input = document.getElementById(
        'market-preview-title-input'
      ) as HTMLTextAreaElement | null
      if (!input) return
      input.focus()
      const blank = replaceQuestion && firstBlank(input.value)
      if (blank) input.setSelectionRange(...blank)
    })
  }

  // Back to the rules field, once the dialog has closed (it puts the focus
  // back where it was).
  const addRules = () => {
    setAskWithoutRules(false)
    requestAnimationFrame(() => {
      document.getElementById('rule-editor')?.scrollIntoView({ block: 'center' })
      descriptionEditor?.commands.focus('end')
    })
  }

  const deadline = getLinkedCloseTimeDescription(formState) ?? formatDeadline(formState)
  const toggleSumToOne = () => {
    const next = !formState.shouldAnswersSumToOne
    updateField('shouldAnswersSumToOne', next)
    updateField('answerProbs', undefined)
    clearError('answerProbs')
    if (
      isRangeMarket &&
      formState.answers.length &&
      isEqual(formState.answers, generateRangeAnswers(!next))
    ) {
      setRangeAnswers(generateRangeAnswers(next))
    }
  }
  const generateRanges = () => {
    const ranges = generateRangeAnswers(!!formState.shouldAnswersSumToOne)
    if (ranges.length < 2) {
      setFieldErrors((prev) => ({
        ...prev,
        range:
          outcomeType === 'DATE'
            ? 'Choose a start and a later end, such as January 2028 and June 2028.'
            : 'Choose a minimum and a larger maximum.',
      }))
      return
    }
    setRangeAnswers(ranges)
    clearError('range')
    clearError('answers')
    const rangeEnd = outcomeType === 'DATE' && getDateRangeEnd(formState.maxString ?? '')
    if (rangeEnd) applyAutomaticCloseTime(question, rangeEnd.valueOf(), { preserveCloseTime: true })
  }

  const editAnswers = (answers: string[], answerProbs?: number[]) => {
    if (isRangeMarket) setRangeAnswers(answers)
    else
      setFormState((prev) => ({
        ...prev,
        answers,
        answerProbs,
        includeSeeResults:
          poll &&
          answers.some((a) => a.trim().toLowerCase() === POLL_SEE_RESULTS_ANSWER.toLowerCase())
            ? false
            : prev.includeSeeResults,
      }))
    clearError('answers')
    clearError('answerProbs')
    clearError('balance')
    clearError('maxSelections')
  }
  const errorCount = Object.keys(fieldErrors).length
  // The template stays chosen while its answer format does.
  const activeTemplate = pickedTemplate?.outcomeType === outcomeType ? pickedTemplate : undefined

  return (
    <div className="text-ink-900 w-full px-4 pb-8 lg:px-8">
      <header className="flex items-center justify-between gap-2 pb-3 pt-4 lg:pt-8">
        <h1 className={PAGE_TITLE_CLASS}>Create</h1>
        <button
          className="text-primary-700 hover:bg-primary-50 inline-flex min-h-11 items-center gap-1 rounded-lg px-2 font-semibold"
          type="button"
          onClick={openDraftsModal}
        >
          Drafts <ChevronDownIcon className="h-4 w-4" />
        </button>
      </header>
      <form
        aria-label="Create market"
        noValidate
        onSubmit={(event) => event.preventDefault()}
        className="space-y-5"
      >
        <fieldset
          disabled={isSubmitting}
          className="border-ink-200 bg-canvas-0 min-w-0 space-y-5 rounded-2xl border p-4 sm:p-6"
        >
          <QuestionTemplatePicker selected={activeTemplate?.id} onPick={pickTemplate} />
          <QuestionField
            state={formState}
            template={activeTemplate}
            error={fieldErrors.question}
            onEditQuestion={(q) => updateField('question', q)}
            onSwitchMarketType={(type, one, addMode, removeOther) => {
              handleTypeChange(type, one ?? true)
              if (addMode) updateField('addAnswersMode', addMode)
              if (removeOther)
                updateField(
                  'answers',
                  formState.answers.filter((a) => a.trim().toLowerCase() !== 'other')
                )
            }}
            similarContracts={similarContracts}
            setSimilarContracts={setSimilarContracts}
            setDismissedSimilarContractTitles={setDismissedSimilarContractTitles}
          />
          <ProminentTypeSelector currentType={outcomeType} onSelectType={handleTypeChange} />
          <ContextualEditorPanel
            state={formState}
            errors={fieldErrors}
            update={updateField}
            setAddMode={handleAddAnswersModeChange}
            toggleSumToOne={toggleSumToOne}
            generateRanges={generateRanges}
          />
          {(outcomeType === 'MULTIPLE_CHOICE' || poll || isRangeMarket) && (
            <AnswerFields
              state={formState}
              errors={fieldErrors}
              onEdit={editAnswers}
              onToggleSeeResults={() =>
                updateField('includeSeeResults', !formState.includeSeeResults)
              }
            />
          )}
          <hr className="border-ink-200" />
          <MarketRules
            poll={poll}
            errors={fieldErrors}
            editor={descriptionEditor}
            deadline={deadline}
            inherited={!!formState.linkedToContractId && !hasManualCloseTime(formState)}
            onOpenCloseDateModal={() => setIsCloseDateModalOpen(true)}
          />
          <div>
            <MarketTopics
              groups={formState.selectedGroups}
              update={(groups) => updateField('selectedGroups', groups)}
            />
            <LinkedMarketField
              contractId={formState.linkedToContractId}
              relation={formState.linkRelation}
              closeTimeState={formState}
              onChange={(link) => {
                setFormState((prev) => selectLinkedMarket(prev, link))
                clearError('closeDate')
              }}
              onParentLoaded={(parent) => {
                if (applyLinkedMarketCloseTime(formState, parent) === formState) return
                setFormState((prev) => applyLinkedMarketCloseTime(prev, parent))
                clearError('closeDate')
              }}
            />
          </div>
          <hr className="border-ink-200" />
          <div className="grid items-center gap-2 sm:grid-cols-[1fr_auto]">
            <label htmlFor="market-audience" className="text-ink-1000 text-lg font-semibold">
              Who can see it?
            </label>
            <select
              id="market-audience"
              className={inputStyle + ' pr-9!'}
              value={formState.visibility}
              onChange={(e) => updateField('visibility', e.target.value)}
            >
              <option value="public">Listed in the club</option>
              <option value="unlisted">Unlisted · members with the link</option>
            </select>
          </div>
          <CostSection
            balance={creator.balance}
            outcomeType={outcomeType ?? 'BINARY'}
            liquidityTier={formState.liquidityTier}
            setLiquidityTier={(tier) => updateField('liquidityTier', tier)}
            numAnswers={numAnswers || undefined}
            isFreeMarket={isFreeMarket}
          />
        </fieldset>
        {errorCount > 0 && (
          <p className="text-error font-semibold" role="alert">
            {errorCount === 1
              ? 'Check the highlighted field before publishing.'
              : 'Check ' + errorCount + ' fields before publishing.'}
          </p>
        )}
        <ActionBar
          state={formState}
          deadline={deadline}
          onSubmit={() => handleSubmit()}
          isSubmitting={isSubmitting}
          submitButtonText={getSubmitButtonText()}
          submitError={submitError}
          onSaveDraft={saveDraftToDb}
          isSavingDraft={isSavingDraft}
        />
      </form>
      {isCloseDateModalOpen && (
        <DeadlineModal
          state={formState}
          close={() => setIsCloseDateModalOpen(false)}
          save={(fields) => {
            setFormState((prev) => ({ ...prev, ...fields, hasManuallyEditedCloseDate: true }))
            clearError('closeDate')
          }}
        />
      )}
      {confirmTemplate && (
        <SwitchFormatModal
          format={getMarketType(confirmTemplate.outcomeType)?.label ?? 'this format'}
          lost={lostSentence(formatWorkLost(formState, confirmTemplate.outcomeType))}
          onSwitch={() => applyQuestionTemplate(confirmTemplate)}
          onClose={() => setConfirmTemplate(undefined)}
        />
      )}
      {askWithoutRules && (
        <PublishWithoutRulesModal
          onAddRules={addRules}
          onPublish={() => handleSubmit(true)}
          onClose={() => setAskWithoutRules(false)}
        />
      )}
      {showDraftsModal && (
        <DraftsModal
          drafts={drafts}
          failed={!!loadDraftsError}
          retry={() => loadDrafts(draftId, true)}
          onReset={handleReset}
          openDraft={openDraft}
          pendingDraft={pendingDraft}
          loadDraft={loadDraftFromDb}
          deleteDraft={deleteDraft}
          deletingDraftId={deletingDraftId}
          close={closeDrafts}
        />
      )}
    </div>
  )
}

function initialState(params?: NewQuestionParams): FormState {
  const type = params?.outcomeType ?? 'BINARY'
  const deadline = getCloseTimeFields(params?.closeTime)
  const answers = params?.answers ?? (type === 'POLL' || type === 'MULTIPLE_CHOICE' ? ['', ''] : [])
  return {
    question: params?.q ?? '',
    outcomeType: type,
    description: params?.description ? JSON.parse(params.description) : undefined,
    answers,
    closeDate: params?.linkedToContractId ? undefined : dayjs().add(7, 'day').format('YYYY-MM-DD'),
    closeHoursMinutes: '23:59',
    neverCloses: false,
    ...deadline,
    hasManuallyEditedCloseDate: false,
    selectedGroups: [],
    visibility: params?.visibility === 'unlisted' ? 'unlisted' : 'public',
    liquidityTier: 100,
    shouldAnswersSumToOne: params?.shouldAnswersSumToOne ?? type !== 'DATE',
    addAnswersMode: params?.addAnswersMode ?? 'DISABLED',
    answerProbs: params?.answerProbs,
    probability: 50,
    min: params?.min,
    max: params?.max,
    minString: params?.min?.toString() ?? '',
    maxString: params?.max?.toString() ?? '',
    unit: params?.unit ?? '',
    midpoints: params?.midpoints ?? [],
    includeSeeResults: !answers.some(
      (a) => a.trim().toLowerCase() === POLL_SEE_RESULTS_ANSWER.toLowerCase()
    ),
    linkedToContractId: params?.linkedToContractId,
    linkRelation: params?.linkRelation,
  }
}
