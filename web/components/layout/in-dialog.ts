import { createContext, type RefObject } from 'react'

/**
 * The panel of the open dialog (Modal) that what renders here is inside, or
 * null on the page: its focus trap, and the layer above the page. A floating
 * part shown from inside one stays inside its panel, so the keyboard can
 * still reach it, and a tap on it isn't taken for one outside the dialog.
 */
export const DialogPanelContext = createContext<RefObject<HTMLElement | null> | null>(null)
