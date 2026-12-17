import { ArrowsPointingOutIcon } from '@heroicons/react/24/outline'
import { Contract } from 'common/contract'
import Image from 'next/image'
import { useState } from 'react'
import { Button, buttonClass } from '../buttons/button'
import { Modal } from '../layout/modal'
import { Tooltip } from '../widgets/tooltip'
import toast from 'react-hot-toast'
import { useMutation } from 'web/hooks/use-mutation'
import { uploadPublicImage } from 'web/lib/api/upload'
import { FileUploadButton } from '../buttons/file-upload-button'
import { LoadingIndicator } from '../widgets/loading-indicator'
import { updateMarket } from 'web/lib/api/api'
import { ModActionBadge } from '../moderation/mod-action'

/**
 * Opens the market's banner at full size. Changing it is the Manage bar's
 * Image button, so this one only shows it, for editors too: two ways to edit
 * one image, one of them over the image, read as two different things.
 */
export function ChangeBannerButton(props: { contract?: Contract; className?: string }) {
  const { className, contract } = props
  const [open, setOpen] = useState(false)
  if (!contract?.coverImageUrl) return null

  return (
    <>
      <Tooltip text="See full banner" noTap className={className}>
        <button
          type="button"
          aria-label="See full banner"
          className="flex min-h-11 min-w-11 items-center justify-center rounded-full bg-black/60 p-2 text-white transition-colors hover:bg-black/80"
          onClick={() => setOpen(true)}
        >
          <ArrowsPointingOutIcon className="h-5 w-5" aria-hidden />
        </button>
      </Tooltip>
      <ChangeBannerModal
        open={open}
        setOpen={setOpen}
        canEdit={false}
        adminAction={false}
        contract={contract}
      />
    </>
  )
}

export const ChangeBannerModal = (props: {
  contract: Contract
  open: boolean
  setOpen: (open: boolean) => void
  canEdit: boolean
  // Can only edit because the user is an admin
  adminAction: boolean
}) => {
  const { open, setOpen, contract, canEdit, adminAction } = props

  const src = contract.coverImageUrl

  return (
    <Modal open={open} setOpen={setOpen} size="xl" className="m-0!">
      <div className="flex flex-col items-center gap-2">
        {src != undefined ? (
          <>
            <Image src={src} width={600} height={400} alt="" className="w-full" />
            {canEdit && (
              <div className="mb-2 flex gap-2">
                <ChangeCoverImageButton contract={contract} adminAction={adminAction}>
                  Change
                </ChangeCoverImageButton>
                <Button
                  color="indigo"
                  onClick={() =>
                    updateMarket({
                      contractId: contract.id,
                      coverImageUrl: null as any,
                    })
                  }
                >
                  {adminAction && <ModActionBadge admin className="mr-1" />}
                  Remove
                </Button>
              </div>
            )}
          </>
        ) : (
          <>
            <div className="bg-ink-100 text-ink-700 flex aspect-1080/720 w-[600px] shrink items-center justify-center text-center italic">
              A canvas awaits
              <br />
              Unseen art in dream's embrace,
              <br />
              Your banner raised.
            </div>
            {canEdit && (
              <ChangeCoverImageButton contract={contract} adminAction={adminAction}>
                Upload
              </ChangeCoverImageButton>
            )}
          </>
        )}
      </div>
    </Modal>
  )
}

const ChangeCoverImageButton = (props: {
  contract: Contract
  adminAction?: boolean
  children: string
}) => {
  const uploadMutation = useMutation(fileHandler, {
    onSuccess(url) {
      updateMarket({ contractId: props.contract.id, coverImageUrl: url })
    },
    onError(error: any) {
      toast.error(error.message ?? error)
    },
  })

  return (
    <FileUploadButton
      onFiles={uploadMutation.mutate}
      disabled={uploadMutation.isLoading}
      className={buttonClass('md', 'indigo')}
    >
      {uploadMutation.isLoading && <LoadingIndicator size="md" className="mr-2" />}
      {props.adminAction && <ModActionBadge admin className="mr-1" />}
      {props.children}
    </FileUploadButton>
  )
}

const fileHandler = async (files: File[]) => {
  if (!files.length) throw new Error('No files selected')
  return await uploadPublicImage('default', files[0])
}
