import { safeLink } from '@opentimeline/events'
import { createElement, type ReactNode } from 'react'
import ReactMarkdown, { type Components } from 'react-markdown'
import remarkGfm from 'remark-gfm'
import { routes } from '../lib/routes.ts'

export function mentionProfileUrl(url: string) {
  const id = url.match(/^timeline:\/\/people\/([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})$/i)?.[1]
  return id ? routes.profile(id) : null
}

const isEventCitation = (url: string) => /^\/events\/[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i.test(url)

const components: Components = {
  h1: ({ children }) => createElement('h2', null, children),
  pre: ({ children }) => createElement('pre', { tabIndex: 0, role: 'group', 'aria-label': 'Code block' }, children),
  a: ({ href, children }) => {
    const profile = href && mentionProfileUrl(href)
    if (profile) return createElement('a', { href: profile, className: 'inline-mention' }, children)
    if (href && isEventCitation(href)) return createElement('a', { href }, children)
    if (href && safeLink(href))
      return createElement('a', { href, target: '_blank', rel: 'noopener noreferrer' }, children)
    return createElement('span', null, children)
  },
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

export function MarkdownText({ text }: { text: string }): ReactNode {
  return createElement(
    ReactMarkdown,
    {
      remarkPlugins: [remarkGfm],
      skipHtml: true,
      urlTransform: (url, key) =>
        key === 'href' && (isEventCitation(url) || safeLink(url) || mentionProfileUrl(url)) ? url : '',
      components,
    },
    text,
  )
}
