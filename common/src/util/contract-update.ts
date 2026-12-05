import type { Contract } from 'common/contract'

/** Topic updates carry a committed revision so slower broadcasts cannot undo them. */
export function mergeContractUpdate<C extends Pick<Contract, 'id'>>(
  current: C,
  update: Partial<Contract>
): C {
  const revision = (current as Partial<Contract>).groupSlugsRevision
  if (
    update.groupSlugsRevision !== undefined &&
    update.groupSlugsRevision < (revision ?? 0)
  )
    return current
  return { ...current, ...update }
}
