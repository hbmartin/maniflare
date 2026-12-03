import { api } from 'web/lib/api/api'

// A User's league row this season, with their rank in their cohort.
export async function getLeagueInfo(userId: string, season: number) {
  const [info] = await api('league-standings', { season, userId })
  return info ?? null
}

// Every league row of a season, most mana earned first.
export async function getLeagueRows(season: number) {
  return api('league-standings', { season })
}
