import Head from 'next/head'
import { ReactNode } from 'react'

import { AuthBackground } from 'web/components/auth/auth-background'
import { Col } from 'web/components/layout/col'
import { InstanceLogoImage } from 'web/components/nav/instance-logo-image'
import { useInstance } from 'web/lib/instance'

/** The sign-in and onboarding pages' frame with the instance's branding. */
export function AuthCard(props: { title: string; children: ReactNode }) {
  const { title, children } = props
  const { name } = useInstance()
  return (
    <Col className="bg-canvas-50 relative isolate min-h-screen items-center px-4 pb-8 pt-16">
      <Head>
        <title>{`${title} · ${name}`}</title>
      </Head>
      <AuthBackground />
      <Col className="relative z-10 w-full max-w-sm gap-6">
        <div className="text-primary-700 flex items-center justify-center gap-2 text-center text-3xl font-semibold">
          <InstanceLogoImage className="h-10 w-10" />
          <span>{name}</span>
        </div>
        <Col className="bg-canvas-0 gap-5 rounded-lg p-6 shadow-md">
          <h1 className="text-ink-900 text-xl font-medium">{title}</h1>
          {children}
        </Col>
      </Col>
    </Col>
  )
}

export const errorMessage = (e: unknown) =>
  e instanceof Error && e.message ? e.message : 'Something went wrong'
