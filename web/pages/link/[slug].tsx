import { useRouter } from 'next/router'
import { useState } from 'react'
import { SEO } from 'web/components/SEO'
import { Title } from 'web/components/widgets/title'
import { claimManalink } from 'web/lib/api/api'
import type { ManalinkInfo } from 'common/manalink'
import { ManalinkCard } from 'web/components/manalink-card'
import { useUser } from 'web/hooks/use-user'
import { Row } from 'web/components/layout/row'
import { Button } from 'web/components/buttons/button'
import { ENV_CONFIG } from 'common/envs/constants'
import { Page } from 'web/components/layout/page'
import { formatMoney } from 'common/util/format'
import { withServerApi } from 'web/lib/api/server-api'

export const getServerSideProps = withServerApi(async (ctx, api) => {
  const { numClaims, ...link } = await api('get-manalink', {
    slug: String(ctx.params?.slug),
  })
  return { props: { link, numClaims } }
})

export default function ClaimPage(props: {
  link: ManalinkInfo
  numClaims: number
}) {
  const { link, numClaims } = props
  const user = useUser()
  const router = useRouter()
  const [claiming, setClaiming] = useState(false)
  const [error, setError] = useState<string | undefined>(undefined)

  return (
    <Page trackPageView={'manalink slug page'}>
      <SEO
        title="Send Mana"
        description="Send mana to anyone via link!"
        url="/send"
      />
      <div className="mx-auto max-w-xl px-2">
        <Row className="items-center justify-between">
          <Title>Claim {formatMoney(link.amount)} mana </Title>
          <div className="my-auto"></div>
        </Row>

        <ManalinkCard info={link} numClaims={numClaims} />

        {error && (
          <section className="text-scarlet-500 my-5">
            <p>Failed to claim manalink.</p>
            <p>{error}</p>
          </section>
        )}

        <Row className="items-center">
          <Button
            onClick={async () => {
              setClaiming(true)
              try {
                if (user == null) {
                  // Still loading: the page is for members only.
                  setClaiming(false)
                  return
                }
                if (user.id == link.creatorId) {
                  throw new Error("You can't claim your own manalink.")
                }
                await claimManalink({ slug: link.slug })
                if (user) router.push(`/${user.username}?claimed-mana=yes`)
              } catch (e) {
                console.log(e)
                const message =
                  e && e instanceof Object ? e.toString() : 'An error occurred.'
                setError(message)
              }
              setClaiming(false)
            }}
            disabled={claiming || !user}
            size="lg"
          >
            {`Claim ${ENV_CONFIG.moneyMoniker}${link.amount}`}
          </Button>
        </Row>
      </div>
    </Page>
  )
}
