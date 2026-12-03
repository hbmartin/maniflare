## Design Principles

### Server-Side Data Fetching

When fetching data in getServerSideProps:

- Wrap it in `withServerApi` from web/lib/api/server-api.ts, which hands it an `api` that calls the same endpoints the browser does, as the request's User
- A 401 from the API sends the visitor to sign-in, and a 404 is the page's 404
- Example:

```ts
export const getServerSideProps = withServerApi(async (ctx, api) => {
  const contract = await api('slug/:slug', { slug: ctx.params!.slug as string })
  return { props: { contract } }
})
```

### Component design patterns

- Break components into small, focused pieces that handle one type of data
- Pass minimal props - e.g. pass answer objects instead of whole contracts
- For shared UI elements like answer displays, prefer passing the specific data needed (answer text, probability, etc.) rather than passing the entire contract
- Keep market-type-specific logic in container components, not shared display components

### Components

Our design system can be found on pages/styles.tsx. You can can find reference implementation of colors, buttons, toggles, and input fields. If you make a new reusable component, add it to the styles page.

- Use Headless UI (v2.2+) for dropdowns and popovers
- Use tiptap for text editors
- We wrap libraries in our own components, for convenience

- Consider dark mode when adding new UI components. Use color classes that respect the current theme (like `outline-purple-700 dark:outline-purple-300`)
  - `canvas`, `ink` (grays), `primary` (indigos), `teal` and `scarlet` already respect dark mode. like `text-ink-700` will be gray-700 in light mode and gray-300 in dark mode. this is defined in globals.css
- Use container classes, wrapping, or width settings to ensure new elements align well with existing ones and are responsive at various screen sizes.
