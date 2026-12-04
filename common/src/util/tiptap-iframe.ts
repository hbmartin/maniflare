// Adopted from https://github.com/ueberdosis/tiptap/blob/main/demos/src/Experiments/Embeds/Vue/iframe.ts

import { Node, mergeAttributes } from '@tiptap/core'

import { isInstanceUrl } from 'common/instance-origin'
import { isSafeUrl } from './safe-url'

export interface IframeOptions {
  HTMLAttributes: {
    [key: string]: any
  }
}

declare module '@tiptap/core' {
  interface Commands<ReturnType> {
    iframe: {
      setIframe: (options: { src: string }) => ReturnType
    }
  }
}

export default Node.create<IframeOptions>({
  name: 'iframe',

  group: 'block',

  atom: true,

  addOptions() {
    return {
      HTMLAttributes: {
        class: 'w-full h-80',
        height: 80 * 4,
        sandbox:
          'allow-scripts allow-same-origin allow-forms allow-popups allow-popups-to-escape-sandbox',
      },
    }
  },

  addAttributes() {
    return {
      src: {
        default: null,
      },
      title: {
        default: 'Embedded content',
      },
      frameBorder: {
        default: 0,
      },
    }
  },

  parseHTML() {
    return [{ tag: 'iframe' }]
  },

  renderHTML({ HTMLAttributes }) {
    const { src, title, frameBorder } = HTMLAttributes

    // Another site's page only, over http(s). The sandbox lets the page run
    // scripts as its own origin, which for a page of this site would be
    // this site's (common/util/rich-text-sanitize.ts checks the same).
    if (!isSafeUrl(src) || isInstanceUrl(src)) {
      return ['div', { class: 'iframe-blocked' }]
    }

    // Only the embed's own attributes, then the options, which set its size
    // and sandbox: a style or class from the content would let the embed
    // cover the page.
    return [
      'iframe',
      mergeAttributes({ src, title, frameBorder }, this.options.HTMLAttributes),
    ]
  },

  addCommands() {
    return {
      setIframe:
        (options: { src: string }) =>
        ({ tr, dispatch }) => {
          const { selection } = tr
          const node = this.type.create(options)

          if (dispatch) {
            tr.replaceRangeWith(selection.from, selection.to, node)
          }

          return true
        },
    }
  },
})
