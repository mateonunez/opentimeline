import { citationId, safeLink } from '@opentimeline/events'
import { type ComponentType, createElement, type ReactNode } from 'react'
import ReactMarkdown, { type Components } from 'react-markdown'
import remarkGfm from 'remark-gfm'
import { routes } from '../lib/routes.ts'

export function mentionProfileUrl(url: string) {
  const id = url.match(/^timeline:\/\/people\/([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})$/i)?.[1]
  return id ? routes.profile(id) : null
}

type CitationRenderer = ComponentType<{ href: string; children: ReactNode }>
function markdownLink(href: string | undefined, children: ReactNode, CitationLink?: CitationRenderer) {
  const profile = href && mentionProfileUrl(href)
  if (profile) return createElement('a', { href: profile, className: 'inline-mention' }, children)
  if (!href || (!citationId(href) && !safeLink(href))) return createElement('span', null, children)
  if (CitationLink) return createElement(CitationLink, { href, children })
  if (citationId(href)) return createElement('a', { href }, children)
  return createElement('a', { href, target: '_blank', rel: 'noopener noreferrer' }, children)
}

const components: Components = {
  h1: ({ children }) => createElement('h2', null, children),
  pre: ({ children }) => createElement('pre', { tabIndex: 0, role: 'group', 'aria-label': 'Code block' }, children),
  a: ({ href, children }) => markdownLink(href, children),
  // Markdown never bypasses authenticated media uploads or starts remote image requests.
  img: ({ alt }) => createElement('span', { className: 'markdown-image-note' }, `[Image: ${alt || 'no description'}]`),
  input: ({ checked }) =>
    createElement('input', {
      type: 'checkbox',
      checked: Boolean(checked),
      disabled: true,
      readOnly: true,
      'aria-label': checked ? 'Completed task' : 'Incomplete task',
    }),
  table: ({ children }) =>
    createElement(
      'div',
      {
        className: 'data-table-scroll content-table markdown-table-scroll',
        tabIndex: 0,
        role: 'group',
        'aria-label': 'Post table',
      },
      createElement('table', null, children),
    ),
  th: ({ children, style }) => createElement('th', { scope: 'col', style }, children),
}

// Keep the anchor component type stable when async citation badges arrive, so its focus survives.
const citationComponents = new WeakMap<CitationRenderer, Components>()
function componentsFor(citationLink?: CitationRenderer) {
  if (!citationLink) return components
  const existing = citationComponents.get(citationLink)
  if (existing) return existing
  const withCitations: Components = {
    ...components,
    a: ({ href, children }) => markdownLink(href, children, citationLink),
  }
  citationComponents.set(citationLink, withCitations)
  return withCitations
}

export function MarkdownText({ text, citationLink }: { text: string; citationLink?: CitationRenderer }): ReactNode {
  return createElement(
    ReactMarkdown,
    {
      remarkPlugins: [remarkGfm],
      skipHtml: true,
      urlTransform: (url, key) =>
        key === 'href' && (citationId(url) || safeLink(url) || mentionProfileUrl(url)) ? url : '',
      components: componentsFor(citationLink),
    },
    text,
  )
}
