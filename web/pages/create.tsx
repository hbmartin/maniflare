'use client'
import { useEffect, useState } from 'react'
import { SEO } from 'web/components/SEO'
import { Page } from 'web/components/layout/page'
import { PageHeader } from 'web/components/layout/page-header'
import { NewQuestionParams, NewContractPanel } from 'web/components/new-contract/new-contract-panel'
import { useDefinedSearchParams } from 'web/hooks/use-defined-search-params'
import { useUser } from 'web/hooks/use-user'

export default function Create() {
  const user = useUser()
  const { searchParams } = useDefinedSearchParams()

  function getURLParams() {
    try {
      if (!searchParams) return {} as NewQuestionParams

      // If there's a 'params' query parameter, it contains JSON-encoded question params
      const paramsString = searchParams.get('params')
      if (paramsString) {
        return JSON.parse(paramsString) as NewQuestionParams
      }

      // Otherwise return empty params (the 'type' parameter is handled separately in NewContractPanel)
      return {} as NewQuestionParams
    } catch (error) {
      console.error('Error parsing URL params:', error)
      return {} as NewQuestionParams
    }
  }

  const [params, setParams] = useState(getURLParams)

  useEffect(() => {
    const params = getURLParams()
    if (!params || Object.keys(params).length === 0) return
    setParams(params)
  }, [searchParams])

  if (user === null) return <div />

  if (user?.isBannedFromPosting)
    return (
      <Page trackPageView={'banned from create page'}>
        <SEO title="Create" description="Create a market for your club." url="/create" />
        <div className="w-full px-4 lg:px-8">
          <PageHeader title="Create" />
          <p>You can’t create markets. Contact an Admin if you need help.</p>
        </div>
      </Page>
    )

  return (
    <Page trackPageView={'create page'} hideFooter>
      <SEO
        title="Create"
        description="Create a market for your club and set the rules for deciding the result."
        url="/create"
      />
      {user && <NewContractPanel params={params} creator={user} />}
    </Page>
  )
}
