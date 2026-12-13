import { CloseButton, Dialog, DialogBackdrop, DialogPanel, DialogTitle } from '@headlessui/react'
import { useEffect, useRef, useState } from 'react'

import { useIsIframe } from 'web/hooks/use-is-iframe'
import { NavIcon, playNavAnimation } from './nav-icons'
import Sidebar from './sidebar'

const iconButtonClass =
  'text-ink-600 hover:bg-ink-100 focus-visible:ring-primary-500 flex h-11 w-11 shrink-0 items-center justify-center rounded-md focus-visible:ring-2 focus-visible:ring-inset'

export function MobileMoreMenu(props: { showInvites: boolean }) {
  const { showInvites } = props
  const [open, setOpen] = useState(false)
  const closeButton = useRef<HTMLButtonElement>(null)
  const isIframe = useIsIframe()

  useEffect(() => {
    if (!open) return
    const desktop = window.matchMedia('(min-width: 1024px)')
    const closeOnDesktop = () => {
      if (desktop.matches) setOpen(false)
    }
    desktop.addEventListener('change', closeOnDesktop)
    closeOnDesktop()
    return () => desktop.removeEventListener('change', closeOnDesktop)
  }, [open])

  if (isIframe) return null

  return (
    <>
      <button
        type="button"
        aria-label="More menu"
        aria-haspopup="dialog"
        aria-expanded={open}
        className={iconButtonClass + ' lg:hidden'}
        onClick={(event) => {
          playNavAnimation(event)
          setOpen(true)
        }}
      >
        <NavIcon name="hamburger-menu" className="h-6 w-6" />
      </button>
      <Dialog
        open={open}
        initialFocus={closeButton}
        onClose={setOpen}
        className="fixed inset-0 z-50 flex justify-end lg:hidden"
      >
        <DialogBackdrop
          transition
          className="bg-canvas-100/75 fixed inset-0 transition-opacity duration-300 ease-linear data-[closed]:opacity-0 motion-reduce:transition-none"
        />
        <DialogPanel
          transition
          className="bg-canvas-0 relative w-full max-w-xs transition duration-300 ease-in-out data-[closed]:translate-x-full motion-reduce:transition-none"
        >
          <DialogTitle className="sr-only">More menu</DialogTitle>
          <Sidebar
            className="mx-2 overflow-y-auto"
            isMobile
            showInvites={showInvites}
            headerAction={
              <CloseButton
                ref={closeButton}
                aria-label="Close menu"
                className={iconButtonClass}
                onClick={playNavAnimation}
              >
                <NavIcon name="cross-2" className="h-5 w-5" />
              </CloseButton>
            }
          />
        </DialogPanel>
      </Dialog>
    </>
  )
}
