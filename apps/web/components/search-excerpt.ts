import { createElement, Fragment } from 'react'
import ReactMarkdown from 'react-markdown'
import remarkGfm from 'remark-gfm'
import { balancedExcerpt, searchExcerptParts } from '../lib/search-excerpt.ts'

type Node = { type: string; value?: string; children?: Node[] }

export function SearchExcerpt({ text, query, markdown = false }: { text: string; query: string; markdown?: boolean }) {
  if (markdown) {
    function highlight(node: Node) {
      node.children = node.children?.flatMap((child): Node[] => {
        if (child.type !== 'text') {
          highlight(child)
          return [child]
        }
        return searchExcerptParts(child.value ?? '', query).map((part) =>
          part.match
            ? { type: 'element', tagName: 'mark', properties: {}, children: [{ type: 'text', value: part.text }] }
            : { type: 'text', value: part.text },
        )
      })
    }
    return createElement(
      ReactMarkdown,
      {
        remarkPlugins: [remarkGfm],
        rehypePlugins: [() => highlight],
        skipHtml: true,
        allowedElements: ['p', 'strong', 'em', 'del', 'code', 'mark', 'br'],
        unwrapDisallowed: true,
        components: { p: 'span' },
      },
      balancedExcerpt(text),
    )
  }
  return createElement(
    Fragment,
    null,
    ...searchExcerptParts(text, query).map((part, i) =>
      part.match ? createElement('mark', { key: i }, part.text) : part.text,
    ),
  )
}
