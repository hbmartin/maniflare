import { HOW_IT_WORKS_SECTIONS } from './sections'

/** The page's sections, at its top: two columns on a phone, so it stays short. */
export function Contents() {
  return (
    <nav aria-labelledby="contents-title" className="mt-4">
      <h2 id="contents-title" className="text-ink-700 text-sm font-semibold">
        On this page
      </h2>
      <ol className="mt-1 grid grid-cols-2 gap-x-4 sm:grid-cols-3">
        {HOW_IT_WORKS_SECTIONS.map(({ id, title }) => (
          <li key={id}>
            <a
              href={'#' + id}
              className="text-primary-700 hover:decoration-primary-400 flex min-h-11 items-center font-semibold decoration-2 underline-offset-4 hover:underline"
            >
              {title}
            </a>
          </li>
        ))}
      </ol>
    </nav>
  )
}
