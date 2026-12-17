// The mana glyph and favicon. An instance's name and address come from the
// Worker's vars at runtime (INSTANCE_NAME; the request's origin), not from
// here.
export type EnvConfig = {
  moneyMoniker: string // e.g. 'Ṁ'
  faviconPath: string // Should be a file in /public
}

export const PROD_CONFIG: EnvConfig = {
  moneyMoniker: 'Ṁ',
  faviconPath: '/favicon.ico',
}
