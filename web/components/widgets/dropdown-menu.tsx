import { Menu, MenuButton, MenuItem, MenuItems, type MenuItemsProps } from '@headlessui/react'
import { EllipsisHorizontalIcon } from '@heroicons/react/20/solid'
import clsx from 'clsx'
import Link from 'next/link'
import { forwardRef, Fragment, ReactNode } from 'react'
import { AnimationOrNothing } from './customizeable-dropdown'
import { MOD_ACTION_TEXT_CLASS, ModActionBadge } from 'web/components/moderation/mod-action'

type AnchorProps = NonNullable<MenuItemsProps['anchor']>

export type DropdownItem = {
  name: string
  buttonContent?: ReactNode
  icon?: ReactNode
  onClick?: () => void | Promise<void>
  isLink?: boolean
  linkProps?: React.AnchorHTMLAttributes<HTMLAnchorElement>
  className?: string
  nonButtonContent?: ReactNode
  closeOnClick?: boolean
  // Only available because the user is a mod or admin
  modAction?: boolean
  // Only available because the user is an admin
  adminAction?: boolean
  // A mod/admin action severe enough to stay red (e.g. superban)
  destructive?: boolean
}

export default function DropdownMenu(props: {
  items: DropdownItem[]
  className?: string
  /** usually an icon */
  buttonContent?: ReactNode | ((open: boolean) => ReactNode)
  /** The button's name for screen readers, when its content doesn't give one. */
  label?: string
  buttonDisabled?: boolean
  buttonClass?: string
  anchor?: AnchorProps
  menuWidth?: string
  menuItemsClass?: string
  selectedItemName?: string
  closeOnClick?: boolean
  withinOverflowContainer?: boolean
}) {
  const {
    items,
    className,
    buttonContent,
    label = 'Open options',
    buttonDisabled,
    buttonClass,
    anchor,
    menuWidth,
    menuItemsClass,
    selectedItemName,
    closeOnClick,
    withinOverflowContainer,
  } = props
  return (
    <Menu as="div" className={clsx('relative inline-block text-left', className)}>
      {({ open, close }) => (
        <>
          <MenuButton
            className={clsx('text-ink-500 hover:text-ink-800 flex items-center', buttonClass)}
            disabled={buttonDisabled}
          >
            {label && <span className="sr-only">{label}</span>}
            {!buttonContent ? (
              <EllipsisHorizontalIcon className="h-5 w-5" aria-hidden="true" />
            ) : typeof buttonContent === 'function' ? (
              buttonContent(open)
            ) : (
              buttonContent
            )}
          </MenuButton>
          <AnimationOrNothing show={open} animate={!withinOverflowContainer}>
            <MenuItems
              anchor={anchor ?? { to: 'bottom', gap: 8, padding: 4 }}
              className={clsx(
                'bg-canvas-0 ring-ink-1000/5 absolute z-30 rounded-md py-1 shadow-lg ring-1 focus:outline-hidden',
                menuWidth ?? 'w-34',
                menuItemsClass
              )}
            >
              {items.map((item) =>
                !!item.nonButtonContent ? (
                  <Fragment key={item.name}>{item.nonButtonContent}</Fragment>
                ) : (
                  <MenuItem key={item.name}>
                    {item.isLink && item.linkProps && item.linkProps.href ? (
                      <MenuLink
                        {...item.linkProps}
                        href={item.linkProps.href}
                        className={clsx(
                          selectedItemName && item.name === selectedItemName
                            ? 'bg-primary-100'
                            : 'data-focus:bg-ink-100 data-focus:text-ink-900',
                          'text-ink-700',
                          'flex w-full items-center gap-2 px-4 py-2 text-left text-sm'
                        )}
                      >
                        {item.icon && <div className="w-5">{item.icon}</div>}
                        {item.buttonContent ?? item.name}
                      </MenuLink>
                    ) : (
                      <button
                        onClick={(e) => {
                          e.stopPropagation()
                          e.preventDefault()
                          if (item.onClick) {
                            item.onClick()
                          }
                          if (closeOnClick || item.closeOnClick) {
                            close()
                          }
                        }}
                        className={clsx(
                          selectedItemName && item.name === selectedItemName
                            ? 'bg-primary-100'
                            : item.modAction || item.adminAction
                              ? 'data-focus:bg-ink-100'
                              : 'data-focus:bg-ink-100 data-focus:text-ink-900',
                          !(item.modAction || item.adminAction)
                            ? 'text-ink-700'
                            : item.destructive
                              ? 'text-error'
                              : MOD_ACTION_TEXT_CLASS,
                          'flex w-full items-center gap-2 px-4 py-2 text-left text-sm',
                          item.className
                        )}
                      >
                        {item.icon && <div className="w-5">{item.icon}</div>}
                        {item.buttonContent ?? item.name}
                        {(item.modAction || item.adminAction) && (
                          <ModActionBadge admin={item.adminAction} className="ml-auto" />
                        )}
                      </button>
                    )}
                  </MenuItem>
                )
              )}
            </MenuItems>
          </AnimationOrNothing>
        </>
      )}
    </Menu>
  )
}

// A menu item's link. One that opens in a new tab is a plain link: the
// router has nothing to do for it, and would fetch the page ahead for nothing.
const MenuLink = forwardRef<
  HTMLAnchorElement,
  React.AnchorHTMLAttributes<HTMLAnchorElement> & { href: string }
>(function MenuLink(props, ref) {
  const { children, ...rest } = props
  if (rest.target === '_blank')
    return (
      <a ref={ref} rel="noopener" {...rest}>
        {children}
      </a>
    )
  return (
    <Link ref={ref} {...rest}>
      {children}
    </Link>
  )
})
