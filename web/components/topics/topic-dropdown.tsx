import { api } from 'web/lib/api/api'

export const blockGroup = async (slug: string) => {
  await api('group/:slug/block', { slug })
}

export const unBlockGroup = async (slug: string) => {
  await api('group/:slug/unblock', { slug })
}
