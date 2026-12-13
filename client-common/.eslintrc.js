// The base rules, plus the rules of hooks: this package is mostly React
// hooks. exhaustive-deps is off, as in web.
const base = require('../.eslintrc.base.js')

module.exports = {
  ...base,
  plugins: [...base.plugins, 'react-hooks'],
  rules: { ...base.rules, 'react-hooks/rules-of-hooks': 'error' },
}
