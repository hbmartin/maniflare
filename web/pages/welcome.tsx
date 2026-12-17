import { afterWelcome } from 'common/auth/auth-pages'
import type { User } from 'common/user'
import type { Welcome } from 'common/welcome'
import { WelcomePage } from 'web/components/welcome/welcome-page'
import { withServerApi } from 'web/lib/api/server-api'

// /welcome: the page a new Member reads once, after picking a username
// (decision Q29). Everything it shows comes with it: their starting mana and
// the example market with its chance. Once read or skipped, it goes on to
// `next` (Home unless they were on their way somewhere).

type Props = { auth: User; welcome: Welcome; next: string }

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
  return {
    props: {
      auth: user,
      welcome: welcome ?? { startingMana: user.totalDeposits, market: null },
      next,
    },
  }
})

export default function WelcomeRoute(props: Props) {
  const { auth, welcome, next } = props
  return <WelcomePage user={auth} welcome={welcome} next={next} />
}
