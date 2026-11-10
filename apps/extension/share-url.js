/** The Timeline address used until the reader sets another in the extension's options. */
export const defaultOrigin = 'http://127.0.0.1:4430'

/**
 * The /share address for what the reader chose (ADR 0061, 0063): the page, a selection, a link or an image, with the
 * page's own description and, for a screenshot, this extension's id so Timeline can collect the picture. Timeline turns
 * it into the For you draft; nothing is published from here. Returns null for an address that is not a web origin.
 */
export function shareUrl(origin, { title = '', text = '', url = '', description = '', capture = '' } = {}) {
  let base
  try {
    base = new URL(origin)
  } catch {
    return null
  }
  if (!['http:', 'https:'].includes(base.protocol) || base.username || base.password) return null
  const query = new URLSearchParams()
  if (title.trim()) query.set('title', title.trim().slice(0, 300))
  if (text.trim()) query.set('text', text.trim().slice(0, 4000))
  if (/^https?:\/\//i.test(url)) query.set('url', url.slice(0, 2048))
  if (description.trim()) query.set('description', description.trim().slice(0, 500))
  if (/^[a-p]{32}$/.test(capture)) query.set('capture', capture)
  return `${base.origin}/share?${query}`
}

// A text fragment names the passage itself; these characters separate its parts, so they are escaped.
const fragmentPart = (words) => encodeURIComponent(words).replace(/-/g, '%2D')

/**
 * A selection shared with its page: the words become a Markdown quote, and the address jumps to that passage
 * (`#:~:text=`, a text fragment). A long selection is named by its first and last words.
 */
export function quoted({ text = '', url = '', ...rest }) {
  const words = text.replace(/\s+/g, ' ').trim()
  if (!words) return { ...rest, text: '', url }
  const quote = text
    .trim()
    .split(/\r?\n/)
    .map((line) => `> ${line.trim()}`.trimEnd())
    .join('\n')
  if (!/^https?:\/\//i.test(url)) return { ...rest, text: quote, url }
  const parts = words.split(' ')
  const fragment =
    parts.length <= 8
      ? fragmentPart(words)
      : `${fragmentPart(parts.slice(0, 4).join(' '))},${fragmentPart(parts.slice(-4).join(' '))}`
  return { ...rest, text: quote, url: `${url.split('#')[0]}#:~:text=${fragment}` }
}

/** What each context menu entry shares, from Chrome's click info and the tab it happened in. */
export function sharedFrom(info, tab) {
  const page = { title: tab?.title ?? '', url: info.pageUrl ?? tab?.url ?? '' }
  if (info.menuItemId === 'share-selection') return quoted({ ...page, text: info.selectionText ?? '' })
  if (info.menuItemId === 'share-link') return { title: info.linkText ?? '', url: info.linkUrl ?? '', text: '' }
  if (info.menuItemId === 'share-image') return { title: page.title, url: info.srcUrl ?? '', text: '' }
  return { ...page, text: '' }
}

/**
 * Runs inside the shared page (so it must stay self-contained): its selection, its own title and its description,
 * read from the page's Open Graph or description tags. Timeline never fetches the address itself.
 */
export function pageDetails() {
  const meta = (...names) => {
    for (const name of names) {
      const value = document.querySelector(`meta[property="${name}"],meta[name="${name}"]`)?.content?.trim()
      if (value) return value
    }
    return ''
  }
  return {
    text: String(getSelection()),
    title: meta('og:title', 'twitter:title') || document.title,
    description: meta('og:description', 'description', 'twitter:description'),
  }
}
