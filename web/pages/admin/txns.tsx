import { EyeSlashIcon } from '@heroicons/react/24/outline'
import { type Txn } from 'common/txn'
import { formatMoney } from 'common/util/format'
import { useState } from 'react'
import { Button, IconButton } from 'web/components/buttons/button'
import { Col } from 'web/components/layout/col'
import { Page } from 'web/components/layout/page'
import { PageHeader } from 'web/components/layout/page-header'
import { Row } from 'web/components/layout/row'
import { SEO } from 'web/components/SEO'
import { Avatar } from 'web/components/widgets/avatar'
import { DateTime } from 'web/components/widgets/date-time'
import { Table } from 'web/components/widgets/table'
import { UserLink } from 'web/components/widgets/user-link'
import { useAdmin } from 'web/hooks/use-admin'
import { useAPIGetter } from 'web/hooks/use-api-getter'
import { useDisplayUserById } from 'web/hooks/use-users'
import { uniq } from 'lodash'
import { usePersistentInMemoryState } from 'client-common/hooks/use-persistent-in-memory-state'

export default function TxnsPage() {
  const isAdmin = useAdmin()
  const [ignoredCategories, setIgnoredCategories] = usePersistentInMemoryState<string[]>(
    [],
    'txns-ignored-categories'
  )
  const [page, setPage] = useState(0)
  const { data } = useAPIGetter(
    'txns',
    isAdmin
      ? {
          limit: 50,
          offset: page * 50,
          token: 'M$',
          fromId: 'BANK',
          ignoreCategories: ignoredCategories,
        }
      : undefined
  )
  if (!isAdmin) return <></>

  return (
    <Page trackPageView={false} width="wide">
      <SEO
        title="Transactions"
        description="Mana the bank paid out, newest first."
        url="/admin/txns"
      />
      <Col className="gap-4 px-4 pb-10 lg:px-8">
        <PageHeader title="Transactions" className="pb-0">
          <div className="flex gap-1">
            <Button color="gray-outline" onClick={() => setPage(page - 1)} disabled={page === 0}>
              Previous
            </Button>
            <Button color="gray-outline" onClick={() => setPage(page + 1)}>
              Next
            </Button>
          </div>
        </PageHeader>
        <p className="text-ink-600 text-sm">Mana the bank paid out, newest first.</p>
        <Row className="gap-2">
          <span>Hidden types:</span>
          <span>{ignoredCategories.join(', ')}</span>
        </Row>
        <Table className="w-full">
          <thead>
            <tr>
              <th>ID</th>
              <th>From</th>
              <th>To</th>
              <th>Amount</th>
              <th>Type</th>
              <th>Created</th>
            </tr>
          </thead>
          <tbody>
            {data?.map((txn) => (
              <TxnRow
                key={txn.id}
                txn={txn}
                onHideCategory={(category) => {
                  setIgnoredCategories(uniq([...ignoredCategories, category]))
                }}
              />
            ))}
          </tbody>
        </Table>
        <div className="flex items-end gap-1">
          <Button color="gray-outline" onClick={() => setPage(page - 1)} disabled={page === 0}>
            Previous
          </Button>
          <Button color="gray-outline" onClick={() => setPage(page + 1)}>
            Next
          </Button>
        </div>
      </Col>
    </Page>
  )
}

const TxnRow = ({
  txn,
  onHideCategory,
}: {
  txn: Txn
  onHideCategory: (category: string) => void
}) => {
  const a = useDisplayUserById(txn.fromId)
  const b = useDisplayUserById(txn.toId)

  return (
    <tr>
      <td>{txn.id}</td>
      <td>
        {txn.fromType === 'USER' && a ? (
          <Row className="gap-1">
            <Avatar
              username={a.username}
              name={a.name}
              userId={a.id}
              avatarUrl={a.avatarUrl}
              size="xs"
            />
            <UserLink user={a} />
          </Row>
        ) : (
          txn.fromId
        )}
      </td>
      <td>
        {txn.toType === 'USER' && b ? (
          <Row className="gap-1">
            <Avatar
              username={b.username}
              name={b.name}
              userId={b.id}
              avatarUrl={b.avatarUrl}
              size="xs"
            />
            <UserLink user={b} />
          </Row>
        ) : (
          txn.toId
        )}
      </td>
      <td className="tabular-nums">{formatMoney(txn.amount)}</td>
      <td>
        <Row className="items-center gap-2">
          {txn.category}
          <IconButton
            size="xs"
            aria-label={'Hide ' + txn.category}
            onClick={() => onHideCategory(txn.category)}
          >
            <EyeSlashIcon className="h-4 w-4" aria-hidden />
          </IconButton>
        </Row>
      </td>
      <td>
        <DateTime time={txn.createdTime} format="date-time" />
      </td>
    </tr>
  )
}
