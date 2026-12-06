import { TrashIcon } from '@heroicons/react/solid'
import { useState } from 'react'
import toast from 'react-hot-toast'
import { ConfirmationButton } from '../buttons/confirmation-button'
import { Col } from '../layout/col'
import { Input } from '../widgets/input'
import { Title } from '../widgets/title'
import { api } from 'web/lib/api/api'
import { signOut } from 'web/lib/auth/client'

export function DeleteYourselfButton(props: { username: string }) {
  const { username } = props

  const deleteAccount = async () => {
    // Deactivates the account, which ends its sessions.
    await api('me/delete', { username })
  }

  const [deleteAccountConfirmation, setDeleteAccountConfirmation] = useState('')

  return (
    <ConfirmationButton
      openModalBtn={{
        className: 'p-2',
        label: 'Deactivate this account',
        icon: <TrashIcon className="mr-1 h-5 w-5" />,
        color: 'red',
      }}
      submitBtn={{
        label: 'Deactivate account',
        color:
          deleteAccountConfirmation == 'deactivate my account' ? 'red' : 'gray',
      }}
      onSubmitWithSuccess={async () => {
        if (deleteAccountConfirmation == 'deactivate my account') {
          toast
            .promise(deleteAccount(), {
              loading: 'Deactivating account...',
              success: () => {
                signOut()
                return 'Account deactivated'
              },
              error: () => {
                return 'Failed to deactivate account'
              },
            })
            .then(() => {
              return true
            })
            .catch(() => {
              return false
            })
        }
        return false
      }}
    >
      <Col>
        <Title>Are you sure?</Title>
        <div className="mb-2">
          You'll be signed out and won't be able to sign in again. Only an Admin
          can reactivate your account.
        </div>
        <div className="mb-6">
          Other members will still see your username, trades, and comments on
          markets. Consider changing your username first.
        </div>
        <Input
          type="text"
          placeholder="Type 'deactivate my account' to confirm"
          className="w-full"
          value={deleteAccountConfirmation}
          onChange={(e) => setDeleteAccountConfirmation(e.target.value)}
        />
      </Col>
    </ConfirmationButton>
  )
}
