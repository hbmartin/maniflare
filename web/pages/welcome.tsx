import { afterWelcome } from 'common/auth/auth-pages'
import type { User } from 'common/user'
import type { Welcome } from 'common/welcome'
import { WelcomePage } from 'web/components/welcome/welcome-page'
import { withServerApi } from 'web/lib/api/server-api'

// /welcome: the page a new Member reads once, after picking a username
// (decision Q29). Everything it shows comes with it: their starting mana and
// the example market with its chance. Once read or skipped, it goes on to
// `next` (Home unless they were on their way somewhere).
//
// Rendering it is what counts as seeing it: the server clears the Member's
// welcome flag here, so Skip before the page's script loads, a closed tab
// and a slow network all leave it seen. A later visit goes straight on.

type Props = { auth: User; welcome: Welcome; next: string; cleared: boolean }

export const getServerSideProps = withServerApi<Props>(async (ctx, api) => {
  const next = afterWelcome(ctx.query.next)
  const [user, welcome] = await Promise.all([
    api('me', {}),
    // Without it, the page still welcomes them: what they joined with, no example.
    api('welcome', {}).catch((e: unknown) => {
      console.error('Could not read the welcome page’s figures', e)
      return null
    }),
  ])
  if (!user.shouldShowWelcome) return { redirect: { destination: next, permanent: false } }
  // If this fails, the page clears the flag itself when the Member leaves.
  const cleared = await api('me/update', { shouldShowWelcome: false }).then(
    () => true,
    (e: unknown) => {
      console.error('Could not clear the welcome', e)
      return false
    }
  )
  return {
    props: {
      auth: { ...user, shouldShowWelcome: !cleared },
      welcome: welcome ?? { startingMana: user.totalDeposits, market: null },
      next,
      cleared,
    },
  }
})

export default function WelcomeRoute(props: Props) {
  const { auth, welcome, next, cleared } = props
  return <WelcomePage user={auth} welcome={welcome} next={next} cleared={cleared} />
}
