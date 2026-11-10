import { safeLink } from '@opentimeline/events'

const urlPattern = /https?:\/\/[^\s<>"']+/u

/**
 * What a paste becomes in the composer: a lone web address adds a link card, and rows separated by tabs (a copy from a
 * spreadsheet) open the table tool with them. Anything else pastes as text.
 */
export function pastedBlock(text: string): { kind: 'link'; url: string } | { kind: 'table'; data: string } | null {
  const trimmed = text.trim()
  if (!trimmed) return null
  if (!/\s/u.test(trimmed) && safeLink(trimmed)) return { kind: 'link', url: trimmed }
  const rows = trimmed.split(/\r?\n/u)
  const columns = rows[0].split('\t').length
  if (rows.length >= 2 && columns >= 2 && rows.every((row) => row.split('\t').length === columns))
    return { kind: 'table', data: trimmed.slice(0, 24000) }
  return null
}

/**
 * A share from another app, the bookmarklet or the extension (title, text, url, the page's description) as a draft.
 * The address becomes a link card named by the shared title and described by the page; without an address the title
 * leads the text unless the text already says it. Apps often put the address in the text instead of url.
 */
export function sharedDraft(input: {
  title?: string | null
  text?: string | null
  url?: string | null
  description?: string | null
}) {
  const title = input.title?.trim() ?? '',
    description = input.description?.replace(/\s+/g, ' ').trim() ?? ''
  let text = input.text?.trim() ?? ''
  const url = [input.url?.trim(), text.match(urlPattern)?.[0]].find((value) => value && safeLink(value))
  if (url) text = text.replace(url, '').trim()
  if (url)
    return {
      text: text.slice(0, 8000),
      blocks: [
        {
          type: 'link' as const,
          url,
          ...(title ? { title: title.slice(0, 160) } : {}),
          ...(description ? { description: description.slice(0, 500) } : {}),
        },
      ],
    }
  return {
    text: [title && !text.includes(title) ? title : '', text].filter(Boolean).join('\n\n').slice(0, 8000),
    blocks: [],
  }
}

/** The bookmarklet: the page's title, address, description and any selected text, opened as a Timeline draft. */
export function bookmarklet(origin: string) {
  return `javascript:(()=>{const d=document.querySelector('meta[property="og:description"],meta[name="description"]');open(${JSON.stringify(`${origin}/share?`)}+new URLSearchParams({title:document.title,text:String(getSelection()),url:location.href,description:d?d.content:''}),'_blank')})()`
}
