import { UsersIcon } from '@heroicons/react/20/solid'
import clsx from 'clsx'
import { useContext, useMemo } from 'react'
import { createPlainTextSerializer, Mention, MentionsInput } from 'react-mentions-ts-core'

import { USERNAME_IN_TEXT } from 'common/util/mentions'
import { DialogPanelContext } from 'web/components/layout/in-dialog'
import { Avatar } from 'web/components/widgets/avatar'
import { useUser } from 'web/hooks/use-user'
import {
  createMentionSuggestions,
  MAX_SUGGESTIONS,
  type MentionOptions,
  type MentionSuggestion,
} from './mention-suggestions'
import type { PlainTextareaProps } from './plain-text-composer'

// Stored as "@name", which is all the text holds (ADR 0010). findMentions reads
// it back by the same rule.
const MENTION = {
  serializer: createPlainTextSerializer('@', { idPattern: USERNAME_IN_TEXT }),
}

/**
 * PlainTextInput's textarea, with Members suggested after an "@". Pass it as
 * `renderTextarea`: only the composers that do load the mentions library.
 */
export function MentionsTextarea(
  props: PlainTextareaProps & Pick<MentionOptions, 'priorityUserIds' | 'offerTraders'>
) {
  const {
    value,
    onValueChange,
    textareaRef,
    className,
    priorityUserIds,
    offerTraders,
    ...textareaProps
  } = props
  const selfId = useUser()?.id
  const priorityKey = priorityUserIds?.join(',')
  const suggest = useMemo(
    () =>
      createMentionSuggestions({ priorityUserIds: priorityKey?.split(','), selfId, offerTraders }),
    [priorityKey, selfId, offerTraders]
  )

  const dialogPanel = useContext(DialogPanelContext)

  return (
    <MentionsInput
      {...textareaProps}
      value={value}
      onMentionsChange={(change) => onValueChange(change.value)}
      inputRef={textareaRef}
      autoResize
      // Undefined is the page's body. Null would be this box, which would clip the list.
      suggestionsPortalHost={() => dialogPanel?.current ?? undefined}
      suggestionsPlacement="auto"
      a11ySuggestionsListLabel="Members"
      classNames={{
        input: className,
        suggestions:
          'bg-canvas-0 ring-ink-300 z-50 mt-1 max-w-xs overflow-hidden rounded-md shadow-lg ring-1',
        suggestionsList: 'max-h-60 overflow-y-auto overscroll-contain py-1',
        suggestionItem: ({ focused }) =>
          clsx(
            'flex min-h-11 cursor-pointer select-none items-center gap-2 px-3 text-sm sm:min-h-9',
            focused ? 'bg-primary-50 text-ink-1000' : 'text-ink-900'
          ),
      }}
    >
      <Mention
        trigger="@"
        definition={MENTION}
        data={suggest}
        renderSuggestion={(suggestion) => (
          <SuggestionRow id={suggestion.id} member={suggestion.member} />
        )}
        // Screen readers still hear that names are loading.
        renderLoading={() => null}
        appendSpaceOnAdd
        maxSuggestions={MAX_SUGGESTIONS}
        debounceMs={150}
        className="bg-primary-100 rounded-sm"
      />
    </MentionsInput>
  )
}

function SuggestionRow(props: MentionSuggestion) {
  const { id, member } = props
  return (
    <>
      <span aria-hidden className="shrink-0">
        {member ? (
          <Avatar
            avatarUrl={member.avatarUrl}
            username={member.username}
            userId={member.id}
            size="xs"
            noLink
          />
        ) : (
          <UsersIcon className="text-ink-500 h-6 w-6" />
        )}
      </span>
      <span className="truncate">@{id}</span>
      {!member && <span className="text-ink-600 truncate">Everyone who bet or voted</span>}
    </>
  )
}
