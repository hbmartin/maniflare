import { Component, ReactNode } from 'react'

/**
 * Shows `fallback` instead of its children when rendering them throws, so a
 * bad piece of content (a comment, a description) can't take down the page.
 */
export class ErrorBoundary extends Component<
  { children: ReactNode; fallback?: ReactNode },
  { failed: boolean }
> {
  state = { failed: false }

  static getDerivedStateFromError() {
    return { failed: true }
  }

  componentDidCatch(error: unknown) {
    console.error('Rendering failed', error)
  }

  render() {
    return this.state.failed ? (this.props.fallback ?? null) : this.props.children
  }
}
