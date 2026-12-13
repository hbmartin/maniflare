// Wording for mana and trades. An instance's name and address come from the
// Worker's vars at runtime (INSTANCE_NAME; the request's origin), not from
// here.
export type EnvConfig = {
  moneyMoniker: string // e.g. 'Ṁ'
  bettor: string // e.g. 'predictor'
  nounBet: string // e.g. 'prediction'
  verbPastBet: string // e.g. 'predicted'
  presentBet?: string // e.g. 'predict'
  faviconPath: string // Should be a file in /public
}

export const PROD_CONFIG: EnvConfig = {
  moneyMoniker: 'Ṁ',
  bettor: 'trader',
  verbPastBet: 'traded',
  nounBet: 'trade',
  faviconPath: '/favicon.ico',
}
