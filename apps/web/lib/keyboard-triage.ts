/** Keyboard triage (preview): which action a key press means, for a layout. Pure, so both layouts are testable. */
export type KeyboardLayout = 'qwerty' | 'colemak'
export type TriageAction =
  | 'next'
  | 'previous'
  | 'open'
  | 'read-next'
  | 'save'
  | 'like'
  | 'reply'
  | 'ask'
  | 'search'
  | 'help'
  | 'go'
  | 'go-following'
  | 'go-saved'
  | 'go-home'

// Colemak puts n/e where QWERTY has j/k, so only navigation moves; e is then taken, and m marks read.
const layouts: Record<KeyboardLayout, Partial<Record<string, TriageAction>>> = {
  qwerty: { j: 'next', k: 'previous', e: 'read-next' },
  colemak: { n: 'next', e: 'previous', m: 'read-next' },
}
const shared: Partial<Record<string, TriageAction>> = {
  o: 'open',
  Enter: 'open',
  s: 'save',
  l: 'like',
  r: 'reply',
  a: 'ask',
  '/': 'search',
  '?': 'help',
  g: 'go',
}
const destinations: Partial<Record<string, TriageAction>> = { f: 'go-following', s: 'go-saved', h: 'go-home' }

export interface KeyTarget {
  tagName?: string
  isContentEditable?: boolean
}
export interface KeyPress {
  key: string
  ctrlKey?: boolean
  metaKey?: boolean
  altKey?: boolean
  shiftKey?: boolean
}

export function isTyping(target: KeyTarget | null | undefined) {
  return Boolean(target && (['INPUT', 'TEXTAREA', 'SELECT'].includes(target.tagName ?? '') || target.isContentEditable))
}

export function triageAction(
  layout: KeyboardLayout,
  press: KeyPress,
  context: { target?: KeyTarget | null; blocked?: boolean; afterGo?: boolean },
): TriageAction | null {
  if (context.blocked || isTyping(context.target)) return null
  if (press.ctrlKey || press.metaKey || press.altKey || (press.shiftKey && press.key !== '?')) return null
  if (context.afterGo) return destinations[press.key] ?? null
  // Enter on a link or button keeps its native meaning.
  if (press.key === 'Enter' && ['A', 'BUTTON', 'SUMMARY'].includes(context.target?.tagName ?? '')) return null
  return layouts[layout][press.key] ?? shared[press.key] ?? null
}

/** The keys of one layout, grouped for the help dialog. */
export function triageHelp(layout: KeyboardLayout) {
  const keys = (action: TriageAction, table: Partial<Record<string, TriageAction>>) =>
    Object.keys(table).filter((key) => table[key] === action)
  const own = (action: TriageAction) => [...keys(action, layouts[layout]), ...keys(action, shared)]
  const go = (action: TriageAction) => keys(action, destinations).map((key) => `g ${key}`)
  return [
    {
      title: 'Move',
      rows: [
        { label: 'Next card', keys: own('next') },
        { label: 'Previous card', keys: own('previous') },
      ],
    },
    {
      title: 'Act on the card',
      rows: [
        { label: 'Open', keys: own('open') },
        { label: 'Mark read and next', keys: own('read-next') },
        { label: 'Save', keys: own('save') },
        { label: 'Like', keys: own('like') },
        { label: 'Reply', keys: own('reply') },
        { label: 'Ask', keys: own('ask') },
      ],
    },
    {
      title: 'Go',
      rows: [
        { label: 'Search', keys: own('search') },
        { label: 'Following', keys: go('go-following') },
        { label: 'Saved', keys: go('go-saved') },
        { label: 'Timeline', keys: go('go-home') },
        { label: 'Shortcuts', keys: own('help') },
      ],
    },
  ]
}
