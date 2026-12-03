/**
 * Every web path in one place. Pages are paths; query parameters carry only search criteria and list filters
 * (ADR 0051).
 */
export const viewPaths: Record<string, string> = {
  home: '/',
  immersive: '/immersive',
  latest: '/latest',
  following: '/latest/following',
  inbox: '/following',
  today: '/today',
  saved: '/saved',
  people: '/folks',
  spaces: '/spaces',
  settings: '/settings',
}
/** A contributor's contributions by kind: [kind, label, path segment under their page]. */
export const profileTabs = [
  ['', 'All', ''],
  ['post', 'Posts', 'posts'],
  ['question', 'Questions', 'questions'],
  ['reply', 'Replies', 'replies'],
] as const
const settingsSections = [
  'personal',
  'notifications',
  'reading',
  'keyboard',
  'capture',
  'previews',
  'access',
  'workspace',
  'agents',
]
const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
export const routeUuid = (value: unknown) => (typeof value === 'string' && uuid.test(value) ? value : undefined)
const searchKeys = ['q', 'authorId', 'kind', 'media', 'topic', 'order', 'relatedTo', 'conversationId', 'space']
export const searchMedia = [
  ['files', 'Files'],
  ['image', 'Images'],
  ['video', 'Videos'],
  ['artifact', 'Documents'],
] as const
export const mediaSearchFilter = (value: unknown) => searchMedia.find(([key]) => key === value)?.[0] ?? ''
export const mediaSearchLabel = (value: string | undefined) =>
  searchMedia.find(([key]) => key === value)?.[1] ?? 'Files'
/** A space's slug as its page path carries it (ADR 0073). */
export const spaceSlugPattern = /^[a-z0-9](?:[a-z0-9-]{0,46}[a-z0-9])?$/

export const spaceSearchFilter = (value: unknown) =>
  typeof value === 'string' && spaceSlugPattern.test(value) ? value : ''

export const routes = {
  view: (view: string) => viewPaths[view] ?? '/',
  feedScroll: viewPaths.immersive,
  settings: (section = 'personal') => (section === 'personal' ? '/settings' : `/settings/${section}`),
  /** `me` is the signed-in contributor's own page. */
  profile: (id: string, kind = '') => {
    const segment = profileTabs.find((tab) => tab[0] === kind)?.[2]
    return `/folks/${id.toLowerCase()}${segment ? `/${segment}` : ''}`
  },
  people: (filter = 'all') => (filter === 'all' ? '/folks' : `/folks?${new URLSearchParams({ filter })}`),
  leaderboard: () => '/folks/leaderboard',
  event: (id: string, fromScroll = false) => `/events/${id}${fromScroll ? '?from=scroll' : ''}`,
  homeBranch: (id: string, session?: string) =>
    `/events/${id}?${new URLSearchParams({ from: 'home', ...(session && { session }) })}#contribution`,
  homeBranchReturn: (storyId: string, session?: string) =>
    `/${session ? `?${new URLSearchParams({ branch: storyId, session })}` : ''}#branch-${storyId}`,
  branchContribution: (id: string, branchId: string) =>
    id === branchId
      ? routes.followingBranch(id)
      : `/events/${id}?${new URLSearchParams({ from: 'following', branch: branchId })}`,
  followingBranch: (id: string) => `/events/${id}?from=following&updates=1&scope=branch`,
  followingStory: (id: string, updates = false) => `/events/${id}?from=following${updates ? '&updates=1' : ''}`,
  space: (slug: string) => `/spaces/${slug}`,
  search: (query: Record<string, string | undefined>) =>
    `/search?${new URLSearchParams(Object.entries(query).filter((entry): entry is [string, string] => Boolean(entry[1])))}`,
  topic: (topic: string) => routes.search({ q: topic, topic }),
}

/** API path: a contributor's own contributions, newest first, the list on their profile page. */
export const profileSearch = (authorId: string, kind: string) =>
  `search?${new URLSearchParams({ authorId, order: 'newest', ...(kind ? { kind } : {}) })}`

export interface TimelinePath {
  view: string
  section?: string
  profile?: string
  kind?: string
  space?: string
}
/** The timeline view a path names, or null when no page lives there. */
export function parseTimelinePath(segments: readonly string[] = []): TimelinePath | null {
  const [first = '', second, third, ...rest] = segments
  if (rest.length) return null
  if (first === 'folks' && second === 'leaderboard') return third === undefined ? { view: 'leaderboard' } : null
  if (first === 'folks' && second) {
    const profile = second === 'me' ? 'me' : uuid.test(second) ? second.toLowerCase() : ''
    const kind = profileTabs.find((tab) => tab[2] === (third ?? ''))?.[0]
    return profile && kind !== undefined ? { view: 'profile', profile, kind } : null
  }
  if (third !== undefined) return null
  if (first === 'settings')
    return !second || settingsSections.includes(second) ? { view: 'settings', section: second ?? 'personal' } : null
  if (first === 'latest' && second === 'following') return { view: 'following' }
  if (first === 'spaces' && second)
    return spaceSlugPattern.test(second.toLowerCase()) ? { view: 'space', space: second.toLowerCase() } : null
  if (second !== undefined) return null
  if (first === 'search') return { view: 'search' }
  const view = Object.entries(viewPaths).find(([, path]) => path === `/${first}`)?.[0]
  return view ? { view } : null
}

const one = (value: unknown) => (typeof value === 'string' ? value : '')
/** Where an old `/?view=…` or `/?q=…` link now lives, or null when the URL is already the home page. */
export function legacyTimelinePath(query: Record<string, string | string[] | undefined>): string | null {
  const view = one(query.view),
    theme = one(query.theme)
  const path = (() => {
    const person = one(query.person) || (view === 'profile' ? one(query.id) : '')
    if (uuid.test(person)) {
      const kind = profileTabs.find(([kind]) => kind && kind === query.kind)?.[0] ?? ''
      return routes.profile(person, kind)
    }
    if (view === 'profile') return routes.people()
    if (view === 'manage') return routes.settings('access')
    if (view === 'settings')
      return routes.settings(settingsSections.includes(one(query.section)) ? one(query.section) : 'personal')
    if (view === 'people') {
      const params = new URLSearchParams()
      for (const key of ['filter', 'q']) if (one(query[key])) params.set(key, one(query[key]))
      return `/folks${params.size ? `?${params}` : ''}`
    }
    if (one(query.q).trim() || one(query.relatedTo) || one(query.conversationId))
      return routes.search(Object.fromEntries(searchKeys.map((key) => [key, one(query[key])])))
    if (view) return routes.view(view)
    return null
  })()
  if (!path) return null
  // Old links carried the theme; keep honoring it once, the cookie remembers it from then on.
  if (theme !== 'light' && theme !== 'dark') return path
  return `${path}${path.includes('?') ? '&' : '?'}theme=${theme}`
}
