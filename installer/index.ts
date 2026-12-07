import {
  authorizationUrl,
  CloudflareError,
  enableSender,
  exchangeCode,
  listZones,
  type OAuthToken,
} from './cloudflare'
import {
  handoffPage,
  pageHeaders,
  pendingPage,
  problem,
  setupScript,
  startPage,
  stylesheet,
  zonePage,
} from './pages'
import type { SenderSelection, SetupSession } from './setup-session'

export { SetupSession } from './setup-session'

const cookieName = '__Host-maniflare-deploy'
const callback = '/cloudflare/callback'

function redirect(location: string, cookie?: string) {
  return new Response(null, {
    status: 303,
    headers: {
      ...pageHeaders,
      Location: location,
      ...(cookie && { 'Set-Cookie': cookie }),
    },
  })
}

function session(request: Request, env: InstallerEnv) {
  const cookie = request.headers
    .get('Cookie')
    ?.split(';')
    .map((item) => item.trim())
    .find((item) => item.startsWith(cookieName + '='))
  const id = cookie?.slice(cookieName.length + 1)
  if (!id || !/^[a-f0-9]{64}$/.test(id)) return
  try {
    return env.SETUP_SESSIONS.get(env.SETUP_SESSIONS.idFromString(id))
  } catch {
    // An ID this namespace did not issue reads as an expired session.
    return
  }
}

// Keep provider bodies, request queries, and raw exceptions out of logs. A
// runtime failure's name (TypeError, say) carries none of them.
function logFailure(path: string, operation: string, error: unknown) {
  const provider = error instanceof CloudflareError
  console.error('Installer request failed', {
    path,
    operation,
    status: provider ? error.status : 500,
    category: provider ? 'provider' : 'runtime',
    ...(!provider && {
      name: error instanceof Error ? error.name : typeof error,
    }),
  })
}

function deployUrl(repository: string) {
  const url = new URL('https://deploy.workers.cloudflare.com/')
  url.searchParams.set('url', repository)
  return url
}

const expired = () =>
  problem('Setup expired', 'Connect to Cloudflare again to continue.', 401)

// A domain is already being set up, chosen in another tab or before going
// back to the domain list: choosing it again is harmless, another is refused.
const reselect = (selection: SenderSelection, zoneId: string) =>
  selection.zone.id === zoneId
    ? redirect('/setup')
    : problem(
        'Domain selection changed',
        'Another domain is already being set up.',
        409,
        { href: '/setup', label: 'Return to setup' }
      )

async function checkSender(
  session: DurableObjectStub<SetupSession>,
  token: string,
  selection: SenderSelection
) {
  let enabled: boolean
  try {
    enabled = await enableSender(token, selection.zone)
  } catch (error) {
    logFailure('/sender', 'check-sender', error)
    if (error instanceof CloudflareError && error.status === 401) {
      const current = await session.current()
      if (
        current &&
        (current.stage !== 'authorized' ||
          current.selection?.id !== selection.id)
      )
        return redirect('/setup')
      return expired()
    }
    const failure =
      error instanceof CloudflareError && error.status === 403 ? 403 : 502
    const result = await session.recordCheck(selection.id, failure)
    if (result === 'expired') return expired()
    if (result === 'stale') return redirect('/setup')
    return pendingPage({ ...selection, failure })
  }
  if (enabled) await session.complete(selection.id)
  else if ((await session.recordCheck(selection.id)) === 'expired')
    return expired()
  return redirect('/setup')
}

async function handle(request: Request, env: InstallerEnv) {
  const url = new URL(request.url)
  if (
    !env.CLOUDFLARE_CLIENT_ID ||
    !env.CLOUDFLARE_CLIENT_SECRET ||
    !/^https:\/\/github\.com\/[\w.-]+\/[\w.-]+\/?$/.test(
      env.DEPLOY_REPOSITORY
    ) ||
    url.origin !== env.INSTALLER_ORIGIN
  ) {
    return problem(
      'Setup is unavailable',
      'The Maniflare installer is still being configured.',
      503
    )
  }

  const { pathname } = url
  const { method } = request
  if (method === 'GET') {
    if (pathname === '/') return startPage()
    if (pathname === '/setup.css' || pathname === '/setup.js') {
      const css = pathname === '/setup.css'
      return new Response(css ? stylesheet : setupScript, {
        headers: {
          ...pageHeaders,
          'Content-Type': css
            ? 'text/css; charset=utf-8'
            : 'text/javascript; charset=utf-8',
        },
      })
    }
  } else if (method === 'POST') {
    if (request.headers.get('Origin') !== url.origin) {
      return problem(
        'Invalid request',
        'Open the installer and try again.',
        403
      )
    }
  }

  const redirectUri = url.origin + callback
  if (method === 'POST' && pathname === '/start') {
    const client = request.headers.get('CF-Connecting-IP') ?? 'unknown'
    if (!(await env.START_LIMIT.limit({ key: client })).success) {
      return problem(
        'Too many attempts',
        'Wait a minute, then start again.',
        429
      )
    }
    const id = env.SETUP_SESSIONS.newUniqueId()
    const pending = await env.SETUP_SESSIONS.get(id).begin()
    return redirect(
      await authorizationUrl(
        env.CLOUDFLARE_CLIENT_ID,
        redirectUri,
        pending.state,
        pending.verifier
      ),
      `${cookieName}=${id.toString()}; Max-Age=1800; Path=/; Secure; HttpOnly; SameSite=Lax`
    )
  }

  const setupSession = session(request, env)
  if (method === 'GET' && pathname === callback) {
    const state = url.searchParams.get('state')
    const auth = state && (await setupSession?.claim(state))
    if (!auth || !setupSession) return expired()
    const code = url.searchParams.get('code')
    if (!code || url.searchParams.has('error')) {
      return problem(
        'Cloudflare access was not granted',
        'Authorize zone access and Email Sending to continue.',
        403
      )
    }
    let token: OAuthToken
    try {
      token = await exchangeCode(
        env.CLOUDFLARE_CLIENT_ID,
        env.CLOUDFLARE_CLIENT_SECRET,
        redirectUri,
        code,
        auth.verifier
      )
    } catch (error) {
      // The session was claimed and the code is single-use, so only a new
      // authorization can continue.
      logFailure(pathname, 'exchange-code', error)
      return problem(
        'Cloudflare sign-in failed',
        'Connect to Cloudflare again to continue.',
        502
      )
    }
    await setupSession.authorize(token)
    return redirect('/setup')
  }

  if (
    (method === 'GET' && pathname === '/setup') ||
    (method === 'POST' && pathname === '/sender')
  ) {
    const setup = await setupSession?.current()
    if (!setupSession || !setup) return expired()
    if (setup.stage === 'ready') {
      return method === 'GET'
        ? handoffPage(setup.zone, deployUrl(env.DEPLOY_REPOSITORY))
        : redirect('/setup')
    }
    if (setup.stage !== 'authorized') return expired()
    if (method === 'GET') {
      return setup.selection
        ? pendingPage(setup.selection)
        : zonePage(await listZones(setup.token))
    }

    if (
      !request.headers
        .get('Content-Type')
        ?.startsWith('application/x-www-form-urlencoded')
    ) {
      return problem(
        'Invalid request',
        'Choose a domain in the installer.',
        400
      )
    }

    const form = await request.formData()
    const action = form.get('action')
    if (action === 'select') {
      const id = form.get('zone')
      if (form.get('confirm') !== 'yes' || typeof id !== 'string') {
        return problem(
          'Confirm account setup',
          'Choose a domain and confirm the account prerequisites.',
          400
        )
      }
      if (setup.selection) return reselect(setup.selection, id)
      const zone = (await listZones(setup.token)).find(
        (entry) => entry.id === id
      )
      if (!zone) {
        return problem(
          'Domain unavailable',
          'Choose an active domain from the list.',
          400
        )
      }
      const selection = await setupSession.select(zone)
      if (selection) return checkSender(setupSession, setup.token, selection)
      const current = await setupSession.current()
      return current?.stage === 'authorized' && current.selection
        ? reselect(current.selection, zone.id)
        : redirect('/setup')
    }

    if (action !== 'check' && action !== 'change') {
      return problem('Invalid request', 'Return to the installer.', 400)
    }
    const { selection } = setup
    if (!selection || selection.id !== form.get('selectionId'))
      return redirect('/setup')
    if (action === 'change') {
      await setupSession.deselect(selection.id)
      return redirect('/setup')
    }
    return checkSender(setupSession, setup.token, selection)
  }

  return problem(
    'Page not found',
    'Use the Maniflare deploy button to start.',
    404
  )
}

export default {
  async fetch(request, env) {
    const { pathname } = new URL(request.url)
    const response = await handle(request, env).catch((error: unknown) => {
      logFailure(pathname, 'handle-request', error)
      if (error instanceof CloudflareError) {
        if (error.status === 401) return expired()
        if (error.status === 403) {
          return problem(
            'Cloudflare access denied',
            'Authorize an account where you can read DNS zones and manage Email Sending.',
            403
          )
        }
      }
      return new Response(
        'Cloudflare could not finish setup. Return to /setup to try again or open the installer to reconnect.',
        {
          status: 502,
          headers: {
            ...pageHeaders,
            'Content-Type': 'text/plain; charset=utf-8',
          },
        }
      )
    })
    if (pathname === callback)
      response.headers.set('Referrer-Policy', 'no-referrer')
    return response
  },
} satisfies ExportedHandler<InstallerEnv>
