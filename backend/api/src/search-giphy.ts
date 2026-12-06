import { GiphyFetch } from '@giphy/js-fetch-api'
import { log } from 'shared/monitoring/log'
import { getEnv } from 'shared/runtime/context'
import { APIHandler } from './helpers/endpoint'

// GIF search in the editor works only when the Operator sets GIPHY_KEY.
export const searchgiphy: APIHandler<'searchgiphy'> = async (props) => {
  const { term, limit } = props
  const key = getEnv().GIPHY_KEY
  if (!key) {
    return { status: 'failure', data: 'Missing GIPHY API key' }
  }
  const giphy = new GiphyFetch(key)

  try {
    const res =
      term.length === 0
        ? await giphy.trending({ limit: limit })
        : await giphy.search(term, { limit: limit })
    return { status: 'success', data: res.data }
  } catch (error) {
    // The error carries the request, key and all: it goes to the logs only.
    log.error('GIF search failed', { error: String(error) })
    return { status: 'failure', data: 'GIF search failed' }
  }
}
