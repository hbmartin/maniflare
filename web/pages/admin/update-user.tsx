import { DEFAULT_AVATAR_URL } from 'common/user'
import { FullUser } from 'common/api/user-types'
import { useEffect, useRef, useState } from 'react'
import { toast } from 'react-hot-toast'
import { Button } from 'web/components/buttons/button'
import { Col } from 'web/components/layout/col'
import { Page } from 'web/components/layout/page'
import { PageHeader } from 'web/components/layout/page-header'
import { SectionHeading } from 'web/components/layout/section-heading'
import { Row } from 'web/components/layout/row'
import { SEO } from 'web/components/SEO'
import { Avatar } from 'web/components/widgets/avatar'
import { ExpandingInput } from 'web/components/widgets/expanding-input'
import { Input } from 'web/components/widgets/input'
import { ModActionTag } from 'web/components/moderation/mod-action'
import { useAdmin } from 'web/hooks/use-admin'
import { api } from 'web/lib/api/api'
import { DisplayUser, searchUsers } from 'web/lib/api/users'

// A site-relative image is a valid profile picture, but not a custom URL.
const customAvatar = (url?: string) => (url?.startsWith('/') ? '' : (url ?? ''))

export default function AdminUpdateUserPage() {
  const isAdmin = useAdmin()

  const [query, setQuery] = useState('')
  const [searchResults, setSearchResults] = useState<DisplayUser[]>([])
  const [selectedUser, setSelectedUser] = useState<FullUser | null>(null)
  const [formData, setFormData] = useState({
    username: '',
    avatarUrl: '',
    bio: '',
    website: '',
    twitterHandle: '',
  })
  const [resetAvatar, setResetAvatar] = useState(false)
  const [isSubmitting, setIsSubmitting] = useState(false)

  const requestId = useRef(0)

  // Search for users
  useEffect(() => {
    const id = ++requestId.current
    if (query.length > 1) {
      searchUsers(query, 10).then((results) => {
        if (id === requestId.current) {
          setSearchResults(results)
        }
      })
    } else {
      setSearchResults([])
    }
  }, [query])

  // Update form when user is selected
  useEffect(() => {
    if (selectedUser) {
      setResetAvatar(false)
      setFormData({
        username: selectedUser.username || '',
        avatarUrl: customAvatar(selectedUser.avatarUrl),
        bio: selectedUser.bio || '',
        website: selectedUser.website || '',
        twitterHandle: selectedUser.twitterHandle || '',
      })
    }
  }, [selectedUser])

  const selectUser = (user: DisplayUser) => {
    setSelectedUser(user as FullUser)
    setQuery('')
    setSearchResults([])
  }

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault()
    if (!selectedUser) return

    setIsSubmitting(true)
    try {
      const updates: any = {
        userId: selectedUser.id,
      }

      // Only include changed fields
      if (formData.username !== selectedUser.username) {
        updates.username = formData.username
      }
      if (resetAvatar || formData.avatarUrl !== customAvatar(selectedUser.avatarUrl)) {
        updates.avatarUrl = formData.avatarUrl
      }
      if (formData.bio !== (selectedUser.bio || '')) {
        updates.bio = formData.bio
      }
      if (formData.website !== (selectedUser.website || '')) {
        updates.website = formData.website
      }
      if (formData.twitterHandle !== (selectedUser.twitterHandle || '')) {
        updates.twitterHandle = formData.twitterHandle
      }

      const result = await api('me/update', updates)
      toast.success('Profile updated.')

      // Update selected user with new data
      setSelectedUser(result)
    } catch (error) {
      console.error('Error updating user:', error)
      toast.error(error instanceof Error ? error.message : 'Failed to update the profile')
    } finally {
      setIsSubmitting(false)
    }
  }

  if (!isAdmin) return <></>

  return (
    <Page trackPageView={'admin update user page'}>
      <SEO
        title="Edit a profile"
        description="Change a member's name, photo, bio and links."
        url="/admin/update-user"
      />
      <div className="px-4 pb-10 lg:px-8">
        <PageHeader title="Edit a profile" tip={<ModActionTag admin className="ml-2" />} />

        <Col className="gap-6">
          {/* User Search Section */}
          <div>
            <SectionHeading className="mb-4">Find a member</SectionHeading>
            <div className="relative">
              <Input
                type="text"
                placeholder="Search by username..."
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                className="w-full max-w-md"
              />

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
                        name={user.name}
                        userId={user.id}
                        avatarUrl={user.avatarUrl}
                        size="sm"
                      />
                      <div className="font-medium">@{user.username}</div>
                    </button>
                  ))}
                </div>
              )}
            </div>
          </div>

          {/* Selected User Info */}
          {selectedUser && (
            <div className="border-ink-200 rounded-lg border p-6">
              <SectionHeading className="mb-4">Selected member</SectionHeading>
              <Row className="mb-4 items-center gap-4">
                <Avatar
                  username={selectedUser.username}
                  name={selectedUser.name}
                  userId={selectedUser.id}
                  avatarUrl={
                    resetAvatar && !formData.avatarUrl ? DEFAULT_AVATAR_URL : selectedUser.avatarUrl
                  }
                  size="lg"
                />
                <div>
                  <div className="font-medium">@{selectedUser.username}</div>
                  <div className="text-ink-600 text-sm">ID: {selectedUser.id}</div>
                </div>
              </Row>

              {/* Edit Form */}
              <form onSubmit={handleSubmit} className="space-y-4">
                <div>
                  <label htmlFor="username" className="text-ink-700 mb-2 block text-sm font-medium">
                    Username
                  </label>
                  <Input
                    id="username"
                    type="text"
                    value={formData.username}
                    onChange={(e) =>
                      setFormData((prev) => ({
                        ...prev,
                        username: e.target.value,
                      }))
                    }
                    className="w-full max-w-md"
                  />
                </div>

                <div>
                  <label
                    htmlFor="avatar-url"
                    className="text-ink-700 mb-2 block text-sm font-medium"
                  >
                    Custom avatar URL
                  </label>
                  <Row className="gap-2">
                    <Input
                      id="avatar-url"
                      type="url"
                      placeholder={
                        resetAvatar || selectedUser.avatarUrl === DEFAULT_AVATAR_URL
                          ? 'Default avatar'
                          : 'Current image'
                      }
                      value={formData.avatarUrl}
                      onChange={(e) =>
                        setFormData((prev) => ({
                          ...prev,
                          avatarUrl: e.target.value,
                        }))
                      }
                      className="max-w-md flex-1"
                    />
                    <Button
                      type="button"
                      onClick={() => {
                        setResetAvatar(true)
                        setFormData((prev) => ({ ...prev, avatarUrl: '' }))
                      }}
                      disabled={isSubmitting}
                      color="gray-outline"
                      size="sm"
                    >
                      Use default
                    </Button>
                  </Row>
                </div>

                <div>
                  <label htmlFor="bio" className="text-ink-700 mb-2 block text-sm font-medium">
                    Bio
                  </label>
                  <ExpandingInput
                    id="bio"
                    value={formData.bio}
                    onChange={(e) => setFormData((prev) => ({ ...prev, bio: e.target.value }))}
                    placeholder="e.g. Moved to @NewHandle"
                    rows={3}
                    className="w-full max-w-md"
                  />
                  <div className="text-ink-600 mt-1 text-sm">
                    @mentions and https:// links become clickable on the profile.
                  </div>
                </div>

                <div>
                  <label htmlFor="website" className="text-ink-700 mb-2 block text-sm font-medium">
                    Website
                  </label>
                  <Input
                    id="website"
                    type="text"
                    value={formData.website}
                    onChange={(e) =>
                      setFormData((prev) => ({
                        ...prev,
                        website: e.target.value,
                      }))
                    }
                    placeholder="example.com"
                    className="w-full max-w-md"
                  />
                </div>

                <div>
                  <label
                    htmlFor="twitter-handle"
                    className="text-ink-700 mb-2 block text-sm font-medium"
                  >
                    Twitter / X handle
                  </label>
                  <Input
                    id="twitter-handle"
                    type="text"
                    value={formData.twitterHandle}
                    onChange={(e) =>
                      setFormData((prev) => ({
                        ...prev,
                        twitterHandle: e.target.value,
                      }))
                    }
                    placeholder="username (no @)"
                    className="w-full max-w-md"
                  />
                </div>

                <Row className="gap-4">
                  <Button type="submit" disabled={isSubmitting} loading={isSubmitting}>
                    Update profile
                  </Button>

                  <Button type="button" color="gray-outline" onClick={() => setSelectedUser(null)}>
                    Cancel
                  </Button>
                </Row>
              </form>
            </div>
          )}
        </Col>
      </div>
    </Page>
  )
}
