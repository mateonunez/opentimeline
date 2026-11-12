'use client'
import { credentialAllows, type Feed, type Person, type Principal, type Space, textTitle } from '@opentimeline/events'
import {
  Clock,
  Command,
  CornerDownLeft,
  FileText,
  Keyboard,
  type LucideIcon,
  MessageSquare,
  Moon,
  Plus,
  Search,
  Settings2,
  Sun,
  Trophy,
  UserRound,
} from 'lucide-react'
import { type ReactNode, useEffect, useId, useMemo, useRef, useState } from 'react'
import { clientApi } from '@/lib/client-api'
import { groupCommands, isPaletteKey, type PaletteCommand, rankCommands } from '@/lib/command-palette'
import { recordPreviewUse } from '@/lib/preview-usage'
import { routes } from '@/lib/routes'
import { settingsNavigation } from '@/lib/settings-navigation'
import { navigation } from './app-sidebar'
import { readable, SpaceMark } from './spaces'
import { Button } from './ui/button'
import { Dialog } from './ui/dialog'
import { Input } from './ui/input'

interface Item extends PaletteCommand {
  icon: ReactNode
  /** Where it goes; an item without one runs `run` instead. */
  href?: string
  run?: () => void
  meta?: string
}
const icon = (Icon: LucideIcon) => <Icon size={16} aria-hidden="true" />
const searchDelay = 250

/**
 * The command palette (the `command-palette` preview, ADR 0077): ⌘K or Ctrl+K opens it over any page. Pages, the
 * viewer's spaces, settings and a few actions are filtered here; stories come from the search API, which keeps its
 * own organization and space rules.
 */
export function CommandPalette({
  principal,
  people,
  theme,
  setTheme,
}: {
  principal: Principal
  people: Person[]
  theme: 'light' | 'dark'
  setTheme: (theme: 'light' | 'dark') => void
}) {
  const [open, setOpen] = useState(false),
    [query, setQuery] = useState(''),
    [active, setActive] = useState(0),
    [spaces, setSpaces] = useState<Space[]>([]),
    [stories, setStories] = useState<{ q: string; page: Feed } | null>(null),
    [searching, setSearching] = useState(false),
    [searchError, setSearchError] = useState('')
  const input = useRef<HTMLInputElement>(null),
    spacesRead = useRef(false)
  const listId = useId()
  const q = query.trim()

  useEffect(() => {
    function onKey(event: KeyboardEvent) {
      if (event.isComposing || !isPaletteKey(event)) return
      // Another dialog keeps the keyboard; the palette opens over pages and closes itself.
      if (!open && document.querySelector('dialog[open]')) return
      event.preventDefault()
      setOpen(!open)
    }
    document.addEventListener('keydown', onKey)
    return () => document.removeEventListener('keydown', onKey)
  }, [open])

  useEffect(() => {
    if (!open) return
    setQuery('')
    setActive(0)
    setStories(null)
    // The dialog has just focused its title; typing starts in the field.
    input.current?.focus()
    recordPreviewUse('command-palette')
    if (spacesRead.current) return
    spacesRead.current = true
    void clientApi<{ items: Space[] }>('spaces')
      .then((page) => setSpaces(page.items.filter(readable)))
      .catch(() => {
        // Spaces stay out of the list; the Spaces page explains a failure.
        spacesRead.current = false
      })
  }, [open])

  useEffect(() => {
    setSearchError('')
    if (!open || q.length < 2) {
      setSearching(false)
      setStories(null)
      return
    }
    const controller = new AbortController()
    setSearching(true)
    const timer = setTimeout(() => {
      // The search API resolves the organization and the spaces this viewer reads; the palette adds no scope.
      void clientApi<Feed>(
        `search?${new URLSearchParams({ q, order: 'relevance', limit: '5', collapse: 'story' })}`,
        'GET',
        undefined,
        controller.signal,
      )
        .then((page) => setStories({ q, page }))
        .catch((cause) => {
          if (!controller.signal.aborted)
            setSearchError(cause instanceof Error ? cause.message : 'Could not search stories.')
        })
        .finally(() => {
          if (!controller.signal.aborted) setSearching(false)
        })
    }, searchDelay)
    return () => {
      clearTimeout(timer)
      controller.abort()
    }
  }, [open, q])

  const commands = useMemo<Item[]>(() => {
    const canWrite = principal.actor.role !== 'reader' && credentialAllows(principal, 'publish')
    return [
      ...navigation.map((n) => ({
        id: `page-${n.id}`,
        group: 'Pages',
        label: n.label,
        keywords: n.id === 'home' ? 'for you home feed' : n.id === 'inbox' ? 'inbox notifications' : '',
        href: routes.view(n.id),
        icon: icon(n.icon),
      })),
      {
        id: 'page-latest',
        group: 'Pages',
        label: 'Latest',
        keywords: 'newest',
        href: routes.view('latest'),
        icon: icon(Clock),
      },
      {
        id: 'page-files',
        group: 'Pages',
        label: 'Files',
        keywords: 'images video documents artifacts atlas',
        href: routes.search({ media: 'files' }),
        icon: icon(FileText),
      },
      {
        id: 'page-profile',
        group: 'Pages',
        label: 'Your profile',
        keywords: 'me account',
        href: routes.profile('me'),
        icon: icon(UserRound),
      },
      {
        id: 'page-leaderboard',
        group: 'Pages',
        label: 'Leaderboard',
        keywords: 'agents',
        href: routes.leaderboard(),
        icon: icon(Trophy),
      },
      ...spaces.map((space) => ({
        id: `space-${space.id}`,
        group: 'Spaces',
        label: space.name,
        keywords: `${space.slug} space`,
        href: routes.space(space.slug),
        icon: <SpaceMark space={space} />,
      })),
      ...(canWrite
        ? [
            {
              id: 'new-post',
              group: 'Actions',
              label: 'New post',
              keywords: 'compose write story question',
              icon: icon(Plus),
              // The home page opens its composer in place, as the sidebar's New post does.
              run: () => {
                const composer = document.getElementById('compose-home')
                if (composer) composer.click()
                else location.assign(`${routes.view('home')}#compose-home`)
              },
            },
          ]
        : []),
      {
        id: 'theme',
        group: 'Actions',
        label: theme === 'dark' ? 'Switch to light theme' : 'Switch to dark theme',
        keywords: 'theme appearance dark light',
        icon: icon(theme === 'dark' ? Sun : Moon),
        run: () => setTheme(theme === 'dark' ? 'light' : 'dark'),
      },
      {
        id: 'shortcuts',
        group: 'Actions',
        label: 'Keyboard shortcuts',
        keywords: 'help keys',
        icon: icon(Keyboard),
        run: () => document.querySelector<HTMLButtonElement>('.triage-help-trigger')?.click(),
      },
      ...settingsNavigation(principal, people).sections.map((section) => ({
        id: `settings-${section.id}`,
        group: 'Settings',
        label: section.label,
        keywords: 'settings',
        href: routes.settings(section.id),
        icon: icon(Settings2),
      })),
    ]
  }, [principal, people, spaces, theme, setTheme])

  const groups = useMemo(() => {
    const listed = groupCommands(rankCommands(commands, query))
    if (!q) return listed
    const page = stories?.q === q ? stories.page : null
    const found: Item[] = (page?.items ?? [])
      .filter((event) => !event.deleted)
      .map((event) => ({
        id: `story-${event.id}`,
        group: 'Stories',
        // A matching reply is listed under its story's title, as search results name it.
        label:
          event.presentation?.title ??
          (event.parentId ? page?.stories?.[event.conversationId] : undefined) ??
          textTitle(event.content) ??
          'Untitled',
        meta: [event.actor.name, event.space?.name].filter(Boolean).join(' · '),
        href: routes.event(event.id),
        icon: icon(event.parentId ? MessageSquare : FileText),
      }))
    const all: Item = {
      id: 'search-all',
      group: 'Stories',
      label: `Search for “${q}”`,
      href: routes.search({ q }),
      icon: icon(Search),
    }
    return [...listed, { name: 'Stories', items: [...found, all] }]
  }, [commands, query, q, stories])
  const items = groups.flatMap((group) => group.items)
  const current = Math.min(active, items.length - 1)
  const optionId = (index: number) => `${listId}-option-${index}`

  useEffect(() => {
    if (open) document.getElementById(optionId(current))?.scrollIntoView({ block: 'nearest' })
  })

  function choose(item: Item | undefined) {
    if (!item) return
    setOpen(false)
    if (item.href) return location.assign(item.href)
    // After the dialog has closed and returned focus, so what the action opens takes it from there.
    requestAnimationFrame(() => item.run?.())
  }

  return (
    <>
      <Button
        variant="ghost"
        size="icon"
        className="command-palette-trigger"
        aria-label="Command palette"
        aria-keyshortcuts="Meta+K Control+K"
        title="Command palette (⌘K or Ctrl+K)"
        aria-haspopup="dialog"
        onClick={() => setOpen(true)}
      >
        <Command size={18} aria-hidden="true" />
      </Button>
      <Dialog open={open} onClose={() => setOpen(false)} title="Command palette" className="command-palette">
        <div className="command-palette-field">
          <Search size={16} aria-hidden="true" />
          <Input
            ref={input}
            role="combobox"
            aria-expanded="true"
            aria-controls={listId}
            aria-autocomplete="list"
            aria-activedescendant={items.length ? optionId(current) : undefined}
            aria-label="Go to a page, space or story, or run an action"
            placeholder="Jump to a page, space or story…"
            autoComplete="off"
            spellCheck={false}
            maxLength={120}
            value={query}
            onChange={(e) => {
              setQuery(e.target.value)
              // A new query starts again from the best match.
              setActive(0)
            }}
            onKeyDown={(e) => {
              if (e.nativeEvent.isComposing) return
              const step = { ArrowDown: 1, ArrowUp: -1 }[e.key]
              if (step && items.length) {
                e.preventDefault()
                setActive((current + step + items.length) % items.length)
              } else if (e.key === 'Enter') {
                e.preventDefault()
                choose(items[current])
              }
            }}
          />
        </div>
        <div id={listId} role="listbox" aria-label="Commands" className="command-palette-list">
          {groups.map((group) => (
            // biome-ignore lint/a11y/useSemanticElements: a listbox groups its options with role=group, not a form fieldset
            <div key={group.name} role="group" aria-labelledby={`${listId}-${group.name}`}>
              <div id={`${listId}-${group.name}`} className="command-palette-group">
                {group.name}
              </div>
              {group.items.map((item) => {
                const at = items.indexOf(item)
                return (
                  // biome-ignore lint/a11y/useKeyWithClickEvents: the combobox field owns the keyboard (arrows and Enter)
                  <div
                    key={item.id}
                    id={optionId(at)}
                    role="option"
                    tabIndex={-1}
                    aria-selected={at === current}
                    className="command-palette-option"
                    onPointerMove={() => at !== current && setActive(at)}
                    onClick={() => choose(item)}
                  >
                    <span className="command-palette-icon">{item.icon}</span>
                    <span className="command-palette-label">{item.label}</span>
                    {item.meta && <span className="command-palette-meta">{item.meta}</span>}
                    {at === current && (
                      <CornerDownLeft size={14} aria-hidden="true" className="command-palette-enter" />
                    )}
                  </div>
                )
              })}
            </div>
          ))}
        </div>
        <p className="visually-hidden" role="status">
          {searching ? 'Searching stories…' : searchError || (q ? `${items.length} results.` : '')}
        </p>
        {(searching || searchError) && (
          <p className={searchError ? 'command-palette-note form-error' : 'command-palette-note'} aria-hidden="true">
            {searchError || 'Searching stories…'}
          </p>
        )}
        <div className="command-palette-hints" aria-hidden="true">
          <span>
            <kbd>↑</kbd>
            <kbd>↓</kbd> move
          </span>
          <span>
            <kbd>↵</kbd> open
          </span>
          <span>
            <kbd>esc</kbd> close
          </span>
        </div>
      </Dialog>
    </>
  )
}
