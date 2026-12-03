import { useEffect, useRef, useState } from 'react'
import { toast } from 'react-hot-toast'

import { FullUser } from 'common/api/user-types'
import type { UserRole } from 'common/user'
import { ManageUser } from 'web/components/admin/manage-user'
import { Button } from 'web/components/buttons/button'
import { Col } from 'web/components/layout/col'
import { Page } from 'web/components/layout/page'
import { Row } from 'web/components/layout/row'
import { NoSEO } from 'web/components/NoSEO'
import { Avatar } from 'web/components/widgets/avatar'
import { Input } from 'web/components/widgets/input'
import { Title } from 'web/components/widgets/title'
import { ModActionTag } from 'web/components/moderation/mod-action'
import { useAdmin } from 'web/hooks/use-admin'
import { useRedirectIfSignedOut } from 'web/hooks/use-redirect-if-signed-out'
import { api } from 'web/lib/api/api'
import { DisplayUser, searchUsers, getFullUserById } from 'web/lib/api/users'
import { useRouter } from 'next/router'

export default function AdminUserInfoPage() {
  useRedirectIfSignedOut()
  const isAdmin = useAdmin()
  const router = useRouter()

  const [query, setQuery] = useState('')
  const [searchResults, setSearchResults] = useState<
    Array<DisplayUser & { matchedEmail?: string; matchedOnOldEmail?: boolean }>
  >([])
  const [isSearching, setIsSearching] = useState(false)
  const [selectedUser, setSelectedUser] = useState<FullUser | null>(null)
  const [userInfo, setUserInfo] = useState<{
    email?: string
    oldEmail?: string
    signInEmail?: string
    role: UserRole | null
    deactivatedTime: number | null
  } | null>(null)
  const [isLoadingUserInfo, setIsLoadingUserInfo] = useState(false)
  const requestId = useRef(0)

  // Load user from URL parameter if provided
  useEffect(() => {
    const userId = router.query.userId as string | undefined
    if (userId && isAdmin) {
      getFullUserById(userId).then((user) => {
        if (user) {
          setSelectedUser(user)
        } else {
          toast.error('User not found')
        }
      })
    }
  }, [router.query.userId, isAdmin])

  // Search for users - use email search if query looks like an email
  useEffect(() => {
    const id = ++requestId.current
    if (query.length > 1) {
      const isEmailQuery = query.includes('@')
      setIsSearching(true)

      if (isEmailQuery) {
        api('admin-search-users-by-email', { email: query, limit: 10 })
          .then((results) => {
            if (id === requestId.current) {
              setSearchResults(
                results.map((r) => ({
                  ...r.user,
                  matchedEmail: r.matchedEmail,
                  matchedOnOldEmail: r.matchedOnOldEmail,
                }))
              )
            }
          })
          .finally(() => {
            if (id === requestId.current) setIsSearching(false)
          })
      } else {
        searchUsers(query, 10)
          .then((results) => {
            if (id === requestId.current) {
              setSearchResults(results)
            }
          })
          .finally(() => {
            if (id === requestId.current) setIsSearching(false)
          })
      }
    } else {
      setSearchResults([])
      setIsSearching(false)
    }
  }, [query])

  // Fetch user info when user is selected, and after managing them
  const [infoVersion, setInfoVersion] = useState(0)
  useEffect(() => {
    if (selectedUser) {
      setIsLoadingUserInfo(true)
      api('get-user-info', { userId: selectedUser.id })
        .then((info) => {
          setUserInfo(info)
        })
        .catch((error) => {
          console.error('Error fetching user info:', error)
          toast.error('Failed to fetch user info')
        })
        .finally(() => {
          setIsLoadingUserInfo(false)
        })
    } else {
      setUserInfo(null)
    }
  }, [selectedUser, infoVersion])

  const selectUser = (user: DisplayUser) => {
    setSelectedUser(user as FullUser)
    setQuery('')
    setSearchResults([])
  }

  if (!isAdmin) return <></>

  return (
    <Page trackPageView={'admin user info page'}>
      <NoSEO />
      <div className="mx-8">
        <Title>
          Admin - User Info
          <ModActionTag admin className="ml-2 align-middle" />
        </Title>

        <Col className="gap-6">
          {/* User Search Section */}
          <div>
            <h2 className="mb-4 text-lg font-semibold">Search for User</h2>
            <p className="text-ink-600 mb-4 text-sm">
              Search by username, name, user ID, or email address. Deleted
              accounts will still appear in search results.
            </p>
            <div className="relative">
              <Input
                type="text"
                placeholder="Search by name, username, ID, or email..."
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                className="w-full max-w-md"
              />

              {isSearching && query.includes('@') && (
                <div className="text-ink-600 mt-2 text-sm">
                  Searching by email...
                </div>
              )}

              {searchResults.length > 0 && (
                <div className="bg-canvas-0 border-ink-200 absolute top-full z-10 mt-1 max-h-64 w-full max-w-md overflow-auto rounded-md border shadow-lg">
                  {searchResults.map((user) => (
                    <button
                      key={user.id}
                      className="hover:bg-canvas-50 flex w-full items-center gap-3 p-3 text-left"
                      onClick={() => selectUser(user)}
                    >
                      <Avatar
                        username={user.username}
                        avatarUrl={user.avatarUrl}
                        size="sm"
                      />
                      <div className="min-w-0 flex-1">
                        <div className="font-medium">
                          {user.name}
                          {(user as any).userDeleted && (
                            <span className="ml-2 text-xs text-red-600">
                              [DELETED]
                            </span>
                          )}
                          {(user as any).isBannedFromPosting && (
                            <span
                              className="ml-2 text-xs text-orange-600"
                              title={
                                (user as any).banReason ?? 'No reason provided'
                              }
                            >
                              [BANNED]
                            </span>
                          )}
                        </div>
                        <div className="text-ink-600 text-sm">
                          @{user.username}
                        </div>
                        {user.matchedEmail && (
                          <div className="text-ink-500 truncate text-xs">
                            {user.matchedOnOldEmail ? 'old_email: ' : 'email: '}
                            {user.matchedEmail}
                          </div>
                        )}
                      </div>
                    </button>
                  ))}
                </div>
              )}
            </div>
          </div>

          {/* Selected User Info */}
          {selectedUser && (
            <div className="border-ink-200 rounded-lg border p-6">
              <h2 className="mb-4 text-lg font-semibold">Selected User</h2>
              <Row className="mb-4 items-center gap-4">
                <Avatar
                  username={selectedUser.username}
                  avatarUrl={selectedUser.avatarUrl}
                  size="lg"
                />
                <div>
                  <div className="font-medium">{selectedUser.name}</div>
                  <div className="text-ink-600">@{selectedUser.username}</div>
                  <div className="text-ink-500 text-sm">
                    ID: {selectedUser.id}
                  </div>
                </div>
              </Row>

              {/* Account Status */}
              <div className="border-ink-200 mb-4 space-y-2 rounded border p-4">
                <h3 className="font-semibold">Account Status</h3>
                <Row className="gap-4">
                  <div>
                    <span className="text-ink-600 text-sm">Deleted: </span>
                    <span
                      className={`font-medium ${
                        selectedUser.userDeleted
                          ? 'text-red-600'
                          : 'text-green-600'
                      }`}
                    >
                      {selectedUser.userDeleted ? 'Yes' : 'No'}
                    </span>
                  </div>
                  <div>
                    <span className="text-ink-600 text-sm">
                      Banned from posting:{' '}
                    </span>
                    <span
                      className={`font-medium ${
                        selectedUser.isBannedFromPosting
                          ? 'text-red-600'
                          : 'text-green-600'
                      }`}
                    >
                      {selectedUser.isBannedFromPosting ? 'Yes' : 'No'}
                    </span>
                  </div>
                </Row>
              </div>

              {userInfo && (
                <ManageUser
                  userId={selectedUser.id}
                  role={userInfo.role}
                  deactivatedTime={userInfo.deactivatedTime}
                  onChange={() => setInfoVersion((v) => v + 1)}
                />
              )}

              {/* Email Status */}
              <div className="border-ink-200 mb-4 space-y-3 rounded border p-4">
                <h3 className="font-semibold">Email Status</h3>
                {isLoadingUserInfo ? (
                  <div className="text-ink-600 text-sm">
                    Loading email status...
                  </div>
                ) : userInfo ? (
                  <div className="space-y-2">
                    <div>
                      <span className="text-ink-600 text-sm">
                        Profile email:{' '}
                      </span>
                      <span
                        className={`font-mono text-sm ${
                          userInfo.email ? 'text-green-600' : 'text-red-600'
                        }`}
                      >
                        {userInfo.email || 'None'}
                      </span>
                    </div>
                    <div>
                      <span className="text-ink-600 text-sm">
                        Saved old_e_mail:{' '}
                      </span>
                      <span
                        className={`font-mono text-sm ${
                          userInfo.oldEmail
                            ? 'text-green-600'
                            : 'text-orange-600'
                        }`}
                      >
                        {userInfo.oldEmail || 'None'}
                      </span>
                    </div>
                    <div>
                      <span className="text-ink-600 text-sm">
                        Sign-in email:{' '}
                      </span>
                      <span className="font-mono text-sm text-blue-600">
                        {userInfo.signInEmail || 'Not available'}
                      </span>
                    </div>
                  </div>
                ) : null}
              </div>

              <Row className="gap-3">
                <Button
                  type="button"
                  color="gray"
                  onClick={() => setSelectedUser(null)}
                >
                  Cancel
                </Button>
              </Row>
            </div>
          )}
        </Col>
      </div>
    </Page>
  )
}
