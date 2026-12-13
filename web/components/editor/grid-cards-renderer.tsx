import { createContext, useContext, type ComponentType } from 'react'

export type GridCardsProps = { contractIds?: unknown }

export const GridCardsRenderer = createContext<ComponentType<GridCardsProps> | null>(null)

export function GridCardsNode(props: GridCardsProps) {
  const GridCards = useContext(GridCardsRenderer)
  return GridCards && <GridCards {...props} />
}
