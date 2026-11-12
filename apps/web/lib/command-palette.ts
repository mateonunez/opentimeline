/** Command palette (preview, ADR 0077): which commands match what was typed, best first. Pure, so ranking is testable. */
export interface PaletteCommand {
  id: string
  group: string
  label: string
  /** Other words that find it, such as `settings` for a settings section or a space's slug. */
  keywords?: string
}

const fold = (text: string) => text.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase()
const words = (text: string) => text.split(/[^\p{L}\p{N}]+/u).filter(Boolean)
/** Every letter of `query`, in order, somewhere in `text`: "flwng" finds Following. */
function inOrder(query: string, text: string) {
  let at = 0
  for (const letter of query) {
    at = text.indexOf(letter, at) + 1
    if (!at) return false
  }
  return true
}

/**
 * How well a query matches a command, 0 for no match: the label's start, then a word's start, then anywhere in the
 * label, then every typed word in the label or keywords, then the label's letters in order.
 */
export function commandScore(command: Pick<PaletteCommand, 'label' | 'keywords'>, query: string) {
  const q = fold(query.trim())
  if (!q) return 1
  const label = fold(command.label),
    keywords = fold(command.keywords ?? '')
  if (label.startsWith(q)) return 6
  if (words(label).some((word) => word.startsWith(q))) return 5
  if (label.includes(q)) return 4
  const all = `${label} ${keywords}`
  if (words(q).every((typed) => words(all).some((word) => word.startsWith(typed)))) return 3
  if (words(q).every((typed) => all.includes(typed))) return 2
  return inOrder(q.replace(/\s+/g, ''), label) ? 1 : 0
}

/** The commands that match, best first; equal matches keep the order they were given in. */
export function rankCommands<T extends PaletteCommand>(commands: readonly T[], query: string): T[] {
  return commands
    .map((command, index) => ({ command, index, score: commandScore(command, query) }))
    .filter((entry) => entry.score > 0)
    .sort((a, b) => b.score - a.score || a.index - b.index)
    .map((entry) => entry.command)
}

/** Ranked commands in groups, each group where its best command ranks; the flat order is the keyboard's order. */
export function groupCommands<T extends PaletteCommand>(ranked: readonly T[]) {
  const groups = new Map<string, T[]>()
  for (const command of ranked) groups.set(command.group, [...(groups.get(command.group) ?? []), command])
  return [...groups].map(([name, items]) => ({ name, items }))
}

/** ⌘K on a Mac, Ctrl+K elsewhere: either opens the palette, without Shift or Alt so other shortcuts keep theirs. */
export const isPaletteKey = (press: {
  key: string
  metaKey?: boolean
  ctrlKey?: boolean
  altKey?: boolean
  shiftKey?: boolean
}) => press.key.toLowerCase() === 'k' && Boolean(press.metaKey || press.ctrlKey) && !press.altKey && !press.shiftKey
