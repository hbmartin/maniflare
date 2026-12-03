import { track } from 'web/lib/service/analytics'

export const Footer = () => (
  <footer
    role="contentinfo"
    className="text-ink-400 mb-4 mt-8 w-full text-center text-sm"
  >
    © Manifold Markets, Inc.
    <span className="mx-2">&bull;</span>
    <a
      href="/terms"
      target="_blank"
      className="hover:underline"
      onClick={() => track('Click TOS')}
    >
      Terms
    </a>
    <span className="mx-2">&bull;</span>
    <a
      href="/privacy"
      target="_blank"
      className="hover:underline"
      onClick={() => track('Click Privacy')}
    >
      Privacy
    </a>
  </footer>
)
