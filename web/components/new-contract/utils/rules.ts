import { isTemplateRules } from '../question-templates'

/** Whether the rules say anything. */
export const hasRules = (rules: string | undefined) => !!rules?.trim()

/**
 * Whether a template may fill in the rules: they're empty, or still the
 * starter a template wrote. Anything the Member wrote stays.
 */
export const canReplaceRules = (rules: string | undefined) =>
  !hasRules(rules) || isTemplateRules(rules!.trim())

/**
 * The rules once the answer format changes. A template's starter is written
 * for its own format ("Resolves to the answer that does it" says nothing of a
 * yes/no market), so it goes; anything the Member wrote stays.
 */
export const rulesForNewFormat = (rules: string | undefined) =>
  canReplaceRules(rules) ? '' : rules
