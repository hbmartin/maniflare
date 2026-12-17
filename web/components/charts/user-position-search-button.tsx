import { XMarkIcon } from '@heroicons/react/20/solid'
import { MagnifyingGlassIcon, UserCircleIcon } from '@heroicons/react/24/outline'
import { useState } from 'react'

import { DisplayUser } from 'common/api/user-types'
import { Contract } from 'common/contract'
import { User } from 'common/user'
import { IconButton } from 'web/components/buttons/button'
import { Col } from 'web/components/layout/col'
import { Row } from 'web/components/layout/row'
import { Avatar } from 'web/components/widgets/avatar'
import DropdownMenu from 'web/components/widgets/dropdown-menu'
import { Input } from 'web/components/widgets/input'
import { Tooltip } from 'web/components/widgets/tooltip'
import { useAPIGetter } from 'web/hooks/use-api-getter'
import { track } from 'web/lib/service/analytics'

export const UserPositionSearchButton = (props: {
  contract: Contract
  userHasBet: boolean
  currentUser: User | null | undefined
  displayUser: DisplayUser | null | undefined
  setDisplayUser: (user: DisplayUser | undefined) => void
}) => {
  const { contract, displayUser, currentUser, setDisplayUser } = props

  const [term, setTerm] = useState<string>('')
  const [searchUsers, setSearchUsers] = useState(false)
  const {
    data: users,
    loading,
    error,
    refresh,
  } = useAPIGetter(
    'search-contract-positions',
    searchUsers ? { contractId: contract.id, term, limit: 5 } : undefined,
    undefined,
    'chart-position-search-' + contract.id
  )
  return (
    <Row className="min-w-0 max-w-full items-center gap-1">
      {!searchUsers && displayUser ? (
        <DropdownMenu
          buttonContent={
            <div className={'hover:bg-ink-200 cursor-pointer rounded-lg px-2 py-1.5'}>
              <Tooltip text={'Change or clear member positions'}>
                <Avatar
                  username={displayUser.username}
                  avatarUrl={displayUser.avatarUrl}
                  size={'xs'}
                  noLink={true}
                />
              </Tooltip>
            </div>
          }
          menuWidth={'w-36'}
          items={[
            {
              icon: <XMarkIcon className={'h-4 w-4'} />,
              name: 'Clear member',
              onClick: () => {
                setDisplayUser(undefined)
              },
            },
            {
              icon: <MagnifyingGlassIcon className={'h-4 w-4'} />,
              name: 'Change member',
              onClick: () => {
                setSearchUsers(true)
              },
            },
          ]}
        />
      ) : (
        <IconButton
          size={'xs'}
          className="min-h-11 min-w-11 shrink-0"
          aria-label={searchUsers ? 'Close member position search' : 'Graph member positions'}
          onClick={() => {
            track('click graph user positions button')
            if (searchUsers) {
              setSearchUsers(false)
              setTerm('')
            } else if (props.userHasBet && currentUser) {
              setDisplayUser(currentUser)
            } else if (!searchUsers) {
              setSearchUsers(true)
            }
          }}
        >
          {searchUsers ? (
            <XMarkIcon className={'h-5 w-5'} />
          ) : (
            <Tooltip text={'Graph member positions'}>
              <UserCircleIcon className={'h-5 w-5'} aria-hidden />
            </Tooltip>
          )}
        </IconButton>
      )}
      {searchUsers && (
        <Col className="relative min-w-0">
          <Input
            // eslint-disable-next-line jsx-a11y/no-autofocus -- the field just opened
            autoFocus={true}
            aria-label="Search members"
            placeholder="Search members"
            type={'text'}
            className="min-w-0 w-full"
            value={term}
            onChange={(e) => setTerm(e.target.value)}
          />

          <div className="bg-canvas-0 border-ink-200 text-ink-700 absolute inset-x-0 top-full z-20 mt-1 rounded-xl border p-1 text-sm shadow-lg">
            {error ? (
              <button
                type="button"
                className="text-primary-700 min-h-11 w-full font-semibold"
                onClick={refresh}
              >
                Retry search
              </button>
            ) : loading || !users?.length ? (
              <p role="status" className="px-2 py-3">
                {loading ? 'Searching…' : 'No members found'}
              </p>
            ) : (
              <ul>
                {users.map((user) => (
                  <li key={user.id}>
                    <button
                      type="button"
                      className="text-ink-900 hover:bg-ink-100 flex min-h-11 w-full items-center gap-2 rounded-lg px-2 text-left"
                      onClick={() => {
                        setTerm('')
                        setDisplayUser(user)
                        setSearchUsers(false)
                      }}
                    >
                      <Avatar
                        username={user.username}
                        avatarUrl={user.avatarUrl}
                        size="xs"
                        noLink
                      />
                      <span className="min-w-0 truncate">{user.name}</span>
                    </button>
                  </li>
                ))}
              </ul>
            )}
          </div>
        </Col>
      )}
    </Row>
  )
}
