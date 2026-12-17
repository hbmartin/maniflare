import { useEffect, useState } from 'react'
import { ManaPayTxn } from 'common/txn'
import { sortBy, uniqBy } from 'lodash'
import { useEvent } from 'client-common/hooks/use-event'
import { buildArray } from 'common/util/array'
import { api } from 'web/lib/api/api'

export const useAllManaPayments = () => {
  const [manaPayments, setManaPayments] = useState<ManaPayTxn[] | undefined>(undefined)
  const load = useEvent(() => {
    api('txns', { category: 'MANA_PAYMENT' }).then((payments) => {
      setManaPayments((p) => uniqBy(buildArray(p, payments), 'id') as ManaPayTxn[])
    })
  })

  useEffect(() => {
    load()
  }, [])

  return { payments: sortBy(manaPayments, (txn) => -txn.createdTime), load }
}
