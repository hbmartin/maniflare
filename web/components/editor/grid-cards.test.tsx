import { renderToStaticMarkup } from 'react-dom/server'
import { expect, test } from 'vitest'

import { Content } from 'web/components/widgets/editor'
import { GridCardsRenderer, type GridCardsProps } from './grid-cards-renderer'

function RenderMarkets({ contractIds }: GridCardsProps) {
  return <div>Markets {String(contractIds)}</div>
}

test('passes saved grid-card attributes to the market renderer', () => {
  const html = renderToStaticMarkup(
    <GridCardsRenderer.Provider value={RenderMarkets}>
      <Content
        size="md"
        content={{
          type: 'doc',
          content: [
            {
              type: 'gridCardsComponent',
              attrs: { contractIds: 'first,second' },
            },
          ],
        }}
      />
    </GridCardsRenderer.Provider>
  )

  expect(html).toContain('Markets first,second')
})
