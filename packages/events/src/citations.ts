export type EventCitation = {
  id: string
  state: 'available' | 'superseded' | 'withdrawn'
  replacementId?: string
}

/** Recognize an exact contribution inside this Timeline, including legacy event links. */
export function citationId(href: string, origin?: string) {
  const relative = /^\/(?:events|event)\//i.test(href)
  if (!relative && (!origin || !/^https?:\/\//i.test(href))) return
  const base = origin ?? 'https://timeline.invalid'
  const url = URL.parse(href, base)
  if (url?.origin !== base || url.username || url.password || url.search || url.hash) return
  return url.pathname.match(/^\/events?\/([0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12})\/?$/i)?.[1].toLowerCase()
}
