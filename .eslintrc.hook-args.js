// A `?? []` or `|| {}` passed to a hook is a new value on every render. A hook
// that keys an effect on its argument then runs that effect on every render:
// an endless render loop when the effect sets state, as /create had with
// useListGroupsBySlug(params?.groupSlugs ?? []). useState, useRef and the
// persistent-state hooks only read theirs once, so they are exempt.
// Used by web/.eslintrc.js and .eslintrc.base.js.
module.exports = {
  'no-restricted-syntax': [
    'error',
    {
      selector:
        'CallExpression[callee.name=/^use[A-Z]/]:not([callee.name=/^(useState|useRef|usePersistent)/]) > LogicalExpression[operator=/^(\\?\\?|\\|\\|)$/][right.type=/^(ArrayExpression|ObjectExpression)$/]',
      message:
        'This [] or {} is new on every render, so a hook that keys an effect on it reruns the effect every render (a loop if it sets state). Pass undefined or a module constant. See "React rules" in AGENTS.md.',
    },
    {
      selector:
        'CallExpression[callee.name=/^use(Effect|LayoutEffect|Memo|Callback)$/] > ArrayExpression > LogicalExpression[operator=/^(\\?\\?|\\|\\|)$/][right.type=/^(ArrayExpression|ObjectExpression)$/]',
      message:
        'This [] or {} is new on every render, so it changes the dependencies every render. Depend on a primitive (an id, a length, a joined key) instead. See "React rules" in AGENTS.md.',
    },
  ],
}
