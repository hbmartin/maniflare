import { mergeAttributes, Node } from '@tiptap/core'
import { GridCardsNode } from './grid-cards-renderer'

export default Node.create({
  name: 'gridCardsComponent',

  group: 'block',

  atom: true,

  addAttributes() {
    return {
      contractIds: [],
    }
  },

  parseHTML() {
    return [
      {
        tag: 'grid-cards-component',
      },
    ]
  },

  renderHTML({ HTMLAttributes }) {
    return ['grid-cards-component', mergeAttributes(HTMLAttributes)]
  },

  renderReact(attrs: any) {
    return <GridCardsNode {...attrs} />
  },
})
