// For hook tests that need a browser. Import it before anything else: React
// DOM and web/lib/util/local look for `window` when they load.
import { GlobalRegistrator } from '@happy-dom/global-registrator'

GlobalRegistrator.register({ url: 'http://localhost:3000' })

// Tells React this is a test, so act() waits for renders and effects.
;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT =
  true
