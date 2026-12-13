// The base rules, plus the rules of hooks: this package is mostly React
// hooks. Dependency checking is limited to the shared hooks in this pilot.
const base = require('../.eslintrc.base.js')

module.exports = {
  ...base,
  plugins: [...base.plugins, 'react-hooks'],
  overrides: [
    ...base.overrides,
    {
      files: [
        'src/hooks/use-api-getter.ts',
        'src/hooks/use-api-subscription.ts',
        'src/hooks/use-contract-updates.ts',
        'src/hooks/use-event.ts',
        'src/hooks/use-persistent-state.ts',
      ],
      rules: { 'react-hooks/exhaustive-deps': 'error' },
    },
  ],
  rules: { ...base.rules, 'react-hooks/rules-of-hooks': 'error' },
}
