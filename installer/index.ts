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

// Provider responses and callback URLs can contain OAuth credentials, so
// this logs the path but never the query. Error messages come from
// CloudflareError or the runtime, which carry neither.
function logFailure(path: string, error: unknown) {
  console.error('Installer request failed', {
    path,
    status: error instanceof CloudflareError ? error.status : 500,
    error:
      error instanceof Error ? `${error.name}: ${error.message}` : 'unknown',
  })
}

function deployUrl(repository: string) {
  const url = new URL('https://deploy.workers.cloudflare.com/')
  url.searchParams.set('url', repository)
  return url
}

const expired = () =>
  problem('Setup expired', 'Connect to Cloudflare again to continue.', 401)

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
      logFailure(pathname, error)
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
      return handoffPage(setup.zone, deployUrl(env.DEPLOY_REPOSITORY))
    }
    if (setup.stage !== 'authorized') return expired()
    if (method === 'GET') {
      return setup.zone
        ? pendingPage(setup.zone)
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

    let zone = setup.zone
    let selected = false
    if (!zone) {
      const form = await request.formData()
      const id = form.get('zone')
      if (form.get('confirm') !== 'yes' || typeof id !== 'string') {
        return problem(
          'Confirm account setup',
          'Choose a domain and confirm the account prerequisites.',
          400
        )
      }
      zone = (await listZones(setup.token)).find((entry) => entry.id === id)
      if (!zone) {
        return problem(
          'Domain unavailable',
          'Choose an active domain from the list.',
          400
        )
      }
      if (!(await setupSession.select(zone))) {
        return problem(
          'Domain selection changed',
          'Return to setup and check the selected domain.',
          409
        )
      }
      selected = true
    }

    try {
      if (await enableSender(setup.token, zone)) await setupSession.complete()
    } catch (error) {
      // A zone that can't send must not hold the session. Choosing it again
      // is safe: enableSender reuses a subdomain it already created.
      if (selected) await setupSession.deselect(zone.id)
      throw error
    }
    return redirect('/setup')
  }

  return problem(
    'Page not found',
    'Use the Maniflare deploy button to start.',
    404
  )
}

export default {
  async fetch(request, env) {
    try {
      return await handle(request, env)
    } catch (error) {
      logFailure(new URL(request.url).pathname, error)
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
    }
  },
} satisfies ExportedHandler<InstallerEnv>
