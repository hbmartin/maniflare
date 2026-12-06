import { useState, useEffect } from 'react'
import { PointerMode } from 'web/components/charts/helpers'
import { useUser } from 'web/hooks/use-user'
import { Contract } from 'common/contract'
import { ChartAnnotation } from 'common/chart-annotation'
import { useApiSubscription } from 'client-common/hooks/use-api-subscription'
import { sortBy } from 'lodash'
import { isAdminOrMod } from 'common/user'

export const useAnnotateChartTools = (
  contract: Contract,
  initialChartAnnotations: ChartAnnotation[]
) => {
  const [pointerMode, setPointerMode] = useState<PointerMode>('zoom')
  const [hoveredAnnotation, setHoveredAnnotation] = useState<number | null>(
    null
  )
  const user = useUser()
  const [chartAnnotations, setChartAnnotations] = useState<ChartAnnotation[]>(
    initialChartAnnotations
  )

  const updateHoveredAnnotation = async (hoveredAnnotation: number | null) => {
    if (pointerMode === 'annotate') return

    if (hoveredAnnotation !== null) {
      setPointerMode('examine')
    } else {
      setPointerMode('zoom')
    }
    setHoveredAnnotation(hoveredAnnotation)
  }

  useEffect(() => {
    if (pointerMode === 'annotate') setPointerMode('zoom')
  }, [chartAnnotations.length])

  useApiSubscription({
    topics: [`contract/${contract.id}/chart-annotation`],
    onBroadcast: (msg) => {
      const newAnnotation = msg.data.annotation as ChartAnnotation
      setChartAnnotations((prevAnnotations) =>
        sortBy([...prevAnnotations, newAnnotation], (c) => c.event_time)
      )
    },
  })

  const enableAdd =
    user && (user.id === contract.creatorId || isAdminOrMod(user))
  // Can only annotate because the user is a mod or admin
  const addIsModAction = !!enableAdd && user?.id !== contract.creatorId

  return {
    pointerMode,
    setPointerMode,
    hoveredAnnotation,
    setHoveredAnnotation: updateHoveredAnnotation,
    chartAnnotations,
    enableAdd,
    addIsModAction,
  }
}
