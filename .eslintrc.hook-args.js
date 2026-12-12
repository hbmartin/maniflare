// Fresh fallbacks can churn when they're compared as individual hook inputs.
// React compares the entries of the dependency list, so a fallback for the
// whole list is safe. useState, useRef and the persistent-state hooks are exempt.
// Used by web/.eslintrc.js and .eslintrc.base.js.
const freshFallback =
  'LogicalExpression[operator=/^(\\?\\?|\\|\\|)$/][right.type=/^(ArrayExpression|ObjectExpression)$/]'

const hookCall = (name) =>
  `CallExpression:matches([callee.name=${name}], [callee.object.name="React"][callee.property.name=${name}])`
const twoArgHooks = hookCall(
  '/^use(Effect|LayoutEffect|InsertionEffect|Memo|Callback)$/'
)
const imperativeHandle = hookCall('/^useImperativeHandle$/')

module.exports = {
  'no-restricted-syntax': [
    'error',
    {
      selector: `${hookCall(
        '/^use[A-Z]/'
      )}:not([callee.name=/^(useState|useRef|usePersistent)/], [callee.property.name=/^(useState|useRef|usePersistent)/]) > ${freshFallback}:not(${twoArgHooks} > :nth-child(2), ${imperativeHandle} > :nth-child(3))`,
      message:
        'This [] or {} is new on every render, so a hook that keys an effect on it reruns the effect every render (a loop if it sets state). Pass undefined or a module constant. See "React rules" in AGENTS.md.',
    },
    {
      selector: `:matches(${twoArgHooks} > ArrayExpression:nth-child(2), ${imperativeHandle} > ArrayExpression:nth-child(3)) > ${freshFallback}`,
      message:
        'This [] or {} is new on every render, so it changes the dependencies every render. Depend on a primitive (an id, a length, a joined key) instead. See "React rules" in AGENTS.md.',
    },
  ],
}
