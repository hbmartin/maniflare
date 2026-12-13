import { Component, type ReactNode } from 'react'

import { buttonClass } from 'web/components/buttons/button'

/**
 * Catches a page that throws while rendering, so one broken page shows a way
 * on instead of Next's blank "Application error" screen. The error clears
 * when `resetKey` (the route) changes, or on Try again.
 */
export class AppErrorBoundary extends Component<
  { children: ReactNode; resetKey: string },
  { failed: boolean; resetKey: string }
> {
  constructor(props: { children: ReactNode; resetKey: string }) {
    super(props)
    this.state = { failed: false, resetKey: props.resetKey }
  }

  static getDerivedStateFromProps(
    props: { resetKey: string },
    state: { resetKey: string }
  ) {
    return props.resetKey === state.resetKey
      ? null
      : { failed: false, resetKey: props.resetKey }
  }

  static getDerivedStateFromError() {
    return { failed: true }
  }

  componentDidCatch(error: unknown) {
    console.error('A page failed to render', error)
  }

  render() {
    if (!this.state.failed) return this.props.children
    return <AppErrorFallback onRetry={() => this.setState({ failed: false })} />
  }
}

// Plain markup: whatever threw may be part of the usual page layout.
function AppErrorFallback(props: { onRetry: () => void }) {
  const { onRetry } = props
  return (
    <main
      id="main-content"
      role="alert"
      className="bg-canvas-0 text-ink-1000 flex min-h-screen flex-col items-center justify-center gap-4 px-4 text-center"
    >
      <h1 className="text-2xl font-semibold">Something went wrong</h1>
      <p className="text-ink-600 max-w-sm">
        This page hit an error. Try again, or go back home.
      </p>
      <div className="flex gap-2">
        <button
          type="button"
          className={buttonClass('md', 'indigo')}
          onClick={onRetry}
        >
          Try again
        </button>
        {/* A full page load: the client-side router may be what failed. */}
        {/* eslint-disable-next-line @next/next/no-html-link-for-pages */}
        <a href="/home" className={buttonClass('md', 'gray-outline')}>
          Home
        </a>
      </div>
    </main>
  )
}
