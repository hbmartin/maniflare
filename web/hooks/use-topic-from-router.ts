import { parseAsString, useQueryState } from 'nuqs'

import { TOPIC_KEY } from 'common/group'
import { useAsyncData } from 'web/hooks/use-async-data'
import { getGroupFromSlug } from 'web/lib/api/groups'

export function useTopicFromRouter() {
  const [topicSlug, setTopicSlug] = useQueryState(TOPIC_KEY, parseAsString)
  const topic = useAsyncData(topicSlug || undefined, async (slug) => {
    try {
      return (await getGroupFromSlug(slug)) ?? undefined
    } catch (error) {
      console.error('Could not load the selected topic', error)
      return undefined
    }
  })

  return {
    topicSlug,
    setTopicSlug,
    topic: topic ?? undefined,
    topicLoading: !!topicSlug && topic === null,
  }
}
