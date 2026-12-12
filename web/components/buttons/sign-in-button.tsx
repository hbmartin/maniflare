import clsx from 'clsx'

import { goToSignIn } from 'web/lib/auth/client'
import { withTracking } from 'web/lib/service/analytics'
import { Button } from './button'
import { PlayMoneyDisclaimer } from '../play-money-disclaimer'
import { Col } from '../layout/col'
import { Row } from 'web/components/layout/row'

// Where the button sits, so sign-up clicks can be told apart by page.
const signIn = (location: string) =>
  withTracking(() => goToSignIn(), 'click sign up button', { location })

export const SignInCallout = (props: {
  className?: string
  location?: string
}) => {
  const { className, location = 'sidebar' } = props

  return (
    <Col className={clsx('mt-4', className)}>
      <Button
        color="gradient"
        size="xl"
        onClick={signIn(location)}
        className="w-full"
      >
        Sign in
      </Button>
      <PlayMoneyDisclaimer />
    </Col>
  )
}

export const SignInButton = (props: {
  className?: string
  location: string
}) => {
  const { className, location } = props

  return (
    <Button
      color="gradient"
      size="md"
      onClick={signIn(location)}
      className={className}
    >
      Sign in
    </Button>
  )
}

export const GoogleSignInButton = (props: { onClick: () => any }) => {
  return (
    <Button
      onClick={props.onClick}
      color={'gradient-pink'}
      size={'lg'}
      className=" whitespace-nowrap  shadow-sm outline-2 "
    >
      <Row className={'items-center gap-2 p-2'}>
        <img
          src="/google.svg"
          alt=""
          width={24}
          height={24}
          className="rounded-full bg-white"
        />
        <span>Sign in with Google</span>
      </Row>
    </Button>
  )
}
