import { createContext } from 'react'

/**
 * Whether what renders here is inside an open dialog (Modal): its focus
 * trap, and the layer above the page. A floating part shown from inside
 * one stays inside it, so the keyboard can still reach it.
 */
export const InDialogContext = createContext(false)
