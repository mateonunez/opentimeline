const common = new Set(['and', 'the', 'for', 'with', 'from', 'that', 'this', 'are', 'was', 'not', 'but', 'you', 'all'])
// Common English endings, so a highlight follows the server's stemming: "profiles" also marks "profile".
const ending = /(?:ies|es|s|ed|ing|ly)$/u
/** Highlight positive search terms and their other forms; PostgreSQL remains the matching authority. */
export function searchExcerptParts(text: string, query: string) {
  const positive = [...query.matchAll(/"([^"]+)"|(-?\S+)/gu)].filter(
    (m) => m[1] || (m[2] !== 'OR' && !m[2].startsWith('-')),
  )
  // Short and common words ("a", "of", "and") mark nothing beside other words: they would speckle every line.
  const long = positive.filter((m) => {
    const word = m[2]?.replace(/^#/u, '').toLowerCase()
    return m[1] || (word.length >= 3 && !common.has(word))
  })
  const terms = (long.length ? long : positive).map((m) => {
    // A quoted phrase stays literal. A word marks whole words that start with its stem, as search matched them;
    // a word under three characters marks only itself, never the inside of another word.
    if (m[1]) return m[1].replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
    const word = m[2].replace(/^#/u, '')
    const stem = word.length > 4 ? word.replace(ending, '') : word
    const literal = stem.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
    return `(?<![\\p{L}\\p{N}])${literal}${word.length < 3 ? '(?![\\p{L}\\p{N}])' : '[\\p{L}\\p{N}]*'}`
  })
  if (!terms.length) return [{ text, match: false }]
  return text.split(new RegExp(`(${terms.join('|')})`, 'giu')).map((part, i) => ({ text: part, match: i % 2 === 1 }))
}
/** A search excerpt is a window cut out of Markdown: drop the halves of links and marks the cut left unpaired. */
export function balancedExcerpt(text: string) {
  let out = text
    // Table rules and cell pipes, and heading or quote markers, read as noise once the lines are joined.
    .replace(/\|?(?:\s*:?-{3,}:?\s*\|)+(?:\s*:?-{3,}:?)?/g, ' ')
    .replace(/(?:\s*\|\s*)+/g, ' · ')
    .replace(/(^|\s)(?:#{1,6}|>)\s+/g, '$1')
    .replace(/^\s*·\s*|\s*·\s*$/g, '')
    .replace(/!?\[([^\]\n]*)\]\([^)\n]*\)/g, '$1')
    .replace(/\]\([^)\s]*\)?/g, '')
    .replace(/!?\[(?=[^\]]*$)/g, '')
  for (const mark of ['**', '~~', '`'])
    if (out.split(mark).length % 2 === 0) {
      // An odd count: the cut took the opener when the first mark closes a word, otherwise the closer.
      const first = out.indexOf(mark),
        after = out[first + mark.length]
      const closes = first > 0 && /\S/.test(out[first - 1]) && (after === undefined || /[\s.,;:!?)]/.test(after))
      const at = closes ? first : out.lastIndexOf(mark)
      out = out.slice(0, at) + out.slice(at + mark.length)
    }
  return out
}
