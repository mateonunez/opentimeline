/** What a reader collects for an Ask while reading: a contribution, or a quote from one (Ask anywhere, ADR 0048). */
export interface BasketItem {
  eventId: string
  quote?: string
}
/** The server's limit on an Ask's selected sources. */
export const basketLimit = 15
const quoteLimit = 500
const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

function cleanQuote(quote: unknown) {
  if (typeof quote !== 'string') return ''
  const text = quote
    .replace(/\r\n?/g, '\n')
    .replace(/[ \t]+\n/g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim()
  return text.length > quoteLimit ? `${text.slice(0, quoteLimit - 1).trimEnd()}…` : text
}

/** Adds one piece once; a full basket stays as it is. */
export function addToBasket(items: BasketItem[], item: BasketItem): BasketItem[] {
  const quote = cleanQuote(item.quote)
  const next: BasketItem = { eventId: item.eventId.toLowerCase(), ...(quote ? { quote } : {}) }
  if (!uuid.test(next.eventId) || items.some((i) => i.eventId === next.eventId && i.quote === next.quote)) return items
  return items.length >= basketLimit ? items : [...items, next]
}

/** Session storage is the reader's own, but still parsed as untrusted input. */
export function restoreBasket(value: unknown): BasketItem[] {
  if (!Array.isArray(value)) return []
  return value.reduce<BasketItem[]>(
    (items, item) =>
      item && typeof item === 'object' && typeof item.eventId === 'string' ? addToBasket(items, item) : items,
    [],
  )
}

/** The Ask's selected sources: each contribution once, in the order collected. */
export const basketSources = (items: BasketItem[]) => [...new Set(items.map((i) => i.eventId))]

/** A quote as a Markdown blockquote, signed with its author as a profile mention. */
export function quoteMarkdown(quote: string, author?: { id: string; name: string }) {
  const body = cleanQuote(quote)
    .split('\n')
    .map((line) => (line ? `> ${line}` : '>'))
    .join('\n')
  return author ? `${body}\n>\n> — [${author.name.replace(/[[\]\\]/g, '\\$&')}](timeline://people/${author.id})` : body
}

/** The question first, then each quote with its author. */
export function askMessage(question: string, items: BasketItem[], authors: Map<string, { id: string; name: string }>) {
  return [question.trim(), ...items.flatMap((i) => (i.quote ? [quoteMarkdown(i.quote, authors.get(i.eventId))] : []))]
    .filter(Boolean)
    .join('\n\n')
}
