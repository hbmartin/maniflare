import { describe, expect, it } from 'vitest'

import {
  HOME_CEILING_KIB,
  ROUTE_CEILING_KIB,
  WARMUP_CEILING_KIB,
  measureRoutes,
  overBudget,
} from './check-client-budget.mjs'

const KIB = 1024
const sizes = {
  'static/chunks/main.js': 100 * KIB,
  'static/chunks/pages/_app.js': 150 * KIB,
  'static/chunks/framework.js': 50 * KIB,
  'static/chunks/pages/index.js': 40 * KIB,
  'static/chunks/pages/create.js': 90 * KIB,
  'static/css/app.css': 999 * KIB,
}
const manifest = (pages) => ({
  rootMainFiles: [],
  pages: {
    '/_app': ['static/chunks/main.js', 'static/chunks/pages/_app.js', 'static/css/app.css'],
    ...pages,
  },
})
const sizeOf = (file) => sizes[file]

describe('measureRoutes', () => {
  it("counts the app's shared code once, and each page's own on top", () => {
    const routes = measureRoutes(
      manifest({
        '/': ['static/chunks/framework.js', 'static/chunks/pages/index.js'],
        '/create': ['static/chunks/main.js', 'static/chunks/pages/create.js'],
        '/_error': ['static/chunks/pages/_error.js'],
      }),
      sizeOf
    )
    expect(routes.map((r) => r.route)).toEqual(['/', '/create'])
    const home = routes[0]
    expect(home.shared).toBe(250 * KIB)
    expect(home.own).toBe(90 * KIB)
    expect(home.total).toBe(340 * KIB)
    // main.js is shared, so /create adds only its own page.
    expect(routes[1].own).toBe(90 * KIB)
  })
})

describe('overBudget', () => {
  it('holds Home to its total and other routes to what they add', () => {
    expect(
      overBudget([
        { route: '/', shared: 0, own: 0, total: (HOME_CEILING_KIB + 1) * KIB },
        { route: '/create', shared: 900 * KIB, own: ROUTE_CEILING_KIB * KIB, total: 0 },
        { route: '/admin', shared: 0, own: (ROUTE_CEILING_KIB + 1) * KIB, total: 0 },
      ])
    ).toEqual([
      expect.stringMatching(/^\/: .* over Home's/),
      expect.stringMatching(/^\/admin: adds .* over the/),
    ])
  })
})

describe('the ceilings', () => {
  it("hold Home's warmup of the market page to what that route may add", () => {
    expect(WARMUP_CEILING_KIB).toBeLessThanOrEqual(ROUTE_CEILING_KIB)
  })
})
