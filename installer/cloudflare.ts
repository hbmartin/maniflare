const dashboard = 'https://dash.cloudflare.com'
const api = 'https://api.cloudflare.com/client/v4'

export const oauthScopes = 'zone.read email-sending.write'

export type Zone = {
  id: string
  name: string
  account: { id: string; name: string }
}

export type OAuthToken = { accessToken: string; expiresAt: number }

type SendingDomain = { name: string; tag: string; enabled: boolean }

type ApiResult<T> = {
  success: boolean
  result: T
  result_info?: { total_pages?: number; cursor?: string | null }
}

export class CloudflareError extends Error {
  constructor(readonly status: number) {
    super('Cloudflare could not complete the request')
  }
}

// A parse error quotes the body, which can hold credentials: report only
// that the response was unusable.
const json = <T>(response: Response) =>
  response.json<T>().catch(() => {
    throw new CloudflareError(502)
  })

export function randomToken() {
  return Array.from(crypto.getRandomValues(new Uint8Array(32)), (byte) =>
    byte.toString(16).padStart(2, '0')
  ).join('')
}

export async function authorizationUrl(
  clientId: string,
  redirectUri: string,
  state: string,
  verifier: string
) {
  const hash = new Uint8Array(
    await crypto.subtle.digest('SHA-256', new TextEncoder().encode(verifier))
  )
  const challenge = btoa(String.fromCharCode(...hash))
    .replaceAll('+', '-')
    .replaceAll('/', '_')
    .replace(/=+$/, '')
  const url = new URL('/oauth2/auth', dashboard)
  url.search = new URLSearchParams({
    client_id: clientId,
    redirect_uri: redirectUri,
    response_type: 'code',
    scope: oauthScopes,
    state,
    code_challenge: challenge,
    code_challenge_method: 'S256',
  }).toString()
  return url.toString()
}

export async function exchangeCode(
  clientId: string,
  clientSecret: string,
  redirectUri: string,
  code: string,
  verifier: string
): Promise<OAuthToken> {
  const response = await fetch(dashboard + '/oauth2/token', {
    method: 'POST',
    // Workers support only `follow` and `manual`. A redirect is not ok, so
    // it fails below like any other unexpected response.
    redirect: 'manual',
    signal: AbortSignal.timeout(12_000),
    body: new URLSearchParams({
      grant_type: 'authorization_code',
      client_id: clientId,
      client_secret: clientSecret,
      redirect_uri: redirectUri,
      code,
      code_verifier: verifier,
    }),
  })
  if (!response.ok) throw new CloudflareError(response.status)
  const { access_token, expires_in } = await json<{
    access_token?: string
    expires_in?: number
  }>(response)
  if (!access_token || !expires_in || expires_in <= 0) {
    throw new CloudflareError(502)
  }
  return {
    accessToken: access_token,
    expiresAt: Date.now() + expires_in * 1000,
  }
}

async function cloudflare<T>(
  token: string,
  path: string,
  body?: { name: string }
): Promise<ApiResult<T>> {
  const response = await fetch(api + path, {
    method: body ? 'POST' : 'GET',
    redirect: 'manual',
    signal: AbortSignal.timeout(12_000),
    headers: {
      Authorization: 'Bearer ' + token,
      ...(body && { 'Content-Type': 'application/json' }),
    },
    body: body && JSON.stringify(body),
  })
  if (!response.ok) throw new CloudflareError(response.status)
  const result = await json<ApiResult<T>>(response)
  if (!result.success) throw new CloudflareError(502)
  return result
}

export async function listZones(token: string): Promise<Zone[]> {
  const zones: Zone[] = []
  let page = 1
  let totalPages = 1
  do {
    const response = await cloudflare<Zone[]>(
      token,
      '/zones?status=active&type=full&per_page=50&page=' + page
    )
    zones.push(...response.result)
    totalPages = response.result_info?.total_pages ?? 1
    page++
  } while (page <= totalPages)
  return zones
}

export const senderDomain = (zone: Zone) => 'maniflare-mail.' + zone.name

export async function enableSender(token: string, zone: Zone) {
  const path =
    '/zones/' + encodeURIComponent(zone.id) + '/email/sending/subdomains'
  const name = senderDomain(zone)
  const findDomain = async () => {
    let cursor: string | null | undefined
    do {
      const query = cursor ? '?cursor=' + encodeURIComponent(cursor) : ''
      const response = await cloudflare<SendingDomain[]>(token, path + query)
      const domain = response.result.find((entry) => entry.name === name)
      if (domain) return domain
      cursor = response.result_info?.cursor
    } while (cursor)
  }
  const existing = await findDomain()
  if (existing) return existing.enabled

  try {
    const { result } = await cloudflare<SendingDomain>(token, path, { name })
    return result.enabled
  } catch (error) {
    // Two confirmations can see the same missing domain. Reuse the one
    // Cloudflare created without masking a denial or another provider error.
    if (error instanceof CloudflareError && [400, 409].includes(error.status)) {
      const concurrent = await findDomain()
      if (concurrent) return concurrent.enabled
    }
    throw error
  }
}
