// How it works, section by section (decision Q30). Each id is the section's
// anchor: /how-it-works#chance. Other pages link to them, so keep them.
export const HOW_IT_WORKS_SECTIONS = [
  { id: 'markets', title: 'Markets' },
  { id: 'chance', title: 'Chance and calibration' },
  { id: 'betting', title: 'Betting' },
  { id: 'closing', title: 'Closing and resolution' },
  { id: 'mana', title: 'Your mana' },
  { id: 'rewards', title: 'Quests, streaks and leagues' },
  { id: 'advanced', title: 'Limit orders and loans' },
] as const

export type HowItWorksSectionId = (typeof HOW_IT_WORKS_SECTIONS)[number]['id']

/** Inside the Betting section. /calculator redirects here. */
export const SIMULATOR_ID = 'simulator'

export const sectionTitle = (id: HowItWorksSectionId) =>
  HOW_IT_WORKS_SECTIONS.find((section) => section.id === id)!.title
