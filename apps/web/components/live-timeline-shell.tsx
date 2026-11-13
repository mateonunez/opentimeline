'use client'
import { featurePreviewState, type Person, type Principal, type TimelineEvent } from '@opentimeline/events'
import { Check, ChevronRight, Moon, MoreHorizontal, Search, Sun, X } from 'lucide-react'
import Image from 'next/image'
import type { ComponentProps, Dispatch, RefObject, SetStateAction } from 'react'
import { Button } from '@/components/ui/button'
import { Dialog } from '@/components/ui/dialog'
import { Input } from '@/components/ui/input'
import { clientApi } from '@/lib/client-api'
import type { routes } from '@/lib/routes'
import { navigation } from './app-sidebar'
import { CommandPalette } from './command-palette'
import { InboxIndicator } from './inbox'
import { KeyboardTriage } from './keyboard-triage'
import type { LiveTimeline } from './live-timeline'
import { NavUser } from './nav-user'
import { AccessGuide } from './reading-controls'

const titles: Record<string, string> = {
  home: 'Timeline',
  latest: 'Timeline',
  following: 'Timeline',
  saved: 'Saved',
  people: 'Folks',
  leaderboard: 'Leaderboard',
  spaces: 'Spaces',
  inbox: 'Following',
  today: 'Timeline',
  settings: 'Settings',
}

export function LiveTopbar({
  mobileSearchOpen,
  setMobileSearchOpen,
  link,
  shown,
  view,
  searching,
  feedView,
  peopleFilter,
  initialSearchFilters,
  searchInput,
  searchToggle,
  query,
  setQuery,
  principal,
  people,
  theme,
  setTheme,
  story,
  space,
}: {
  /** A space's page names the space in a breadcrumb under Spaces (ADR 0073). */
  space?: string
  /** A story page, in the feed's frame (ADR 0070), names its kind in a breadcrumb under Timeline. */
  story?: string
  mobileSearchOpen: boolean
  setMobileSearchOpen: (open: boolean) => void
  link: typeof routes.view
  shown?: Person
  view: string
  searching: boolean
  feedView: boolean
  peopleFilter: string
  initialSearchFilters: ComponentProps<typeof LiveTimeline>['initialSearchFilters']
  searchInput: RefObject<HTMLInputElement | null>
  searchToggle: RefObject<HTMLButtonElement | null>
  query: string
  setQuery: (query: string) => void
  principal: Principal
  people: Person[]
  theme: 'light' | 'dark'
  setTheme: (theme: 'light' | 'dark') => void
}) {
  const crumb = story
    ? (['home', story] as const)
    : space
      ? (['spaces', space] as const)
      : shown || view === 'leaderboard'
        ? (['people', shown?.name ?? titles.leaderboard] as const)
        : null
  return (
    <header className={`topbar${mobileSearchOpen ? ' mobile-search-open' : ''}`}>
      <a className="mobile-brand" href={link('home')}>
        <Image src="/assets/timeline-mark.svg" width={29} height={29} alt="Timeline" />
      </a>
      <div className="header-title">
        {crumb ? (
          <nav className="header-crumbs" aria-label="Breadcrumb">
            <a href={link(crumb[0])}>{titles[crumb[0]]}</a>
            <ChevronRight size={14} aria-hidden="true" />
            <span aria-current="page">{crumb[1]}</span>
          </nav>
        ) : (
          <h1>{searching ? 'Search' : titles[view]}</h1>
        )}
      </div>
      {(feedView || view === 'people') && (
        <form
          id="timeline-search"
          className="search-field live-search"
          action={view === 'people' ? link('people') : '/search'}
          onKeyDown={(e) => {
            if (e.key === 'Escape' && matchMedia('(max-width: 700px)').matches) {
              e.preventDefault()
              setMobileSearchOpen(false)
              searchToggle.current?.focus()
            }
          }}
        >
          <Search size={16} />
          {view === 'people' && <Input type="hidden" name="filter" value={peopleFilter} />}
          {view !== 'people' &&
            Object.entries(initialSearchFilters)
              .filter(([, value]) => value)
              .map(([name, value]) => <Input key={name} type="hidden" name={name} value={value} />)}
          <Input
            ref={searchInput}
            type="search"
            name="q"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            aria-label={
              view === 'people'
                ? 'Search contributors'
                : initialSearchFilters.conversationId
                  ? 'Search this conversation'
                  : 'Search timeline'
            }
            placeholder={
              view === 'people'
                ? 'Search folks…'
                : initialSearchFilters.conversationId
                  ? 'Search this conversation…'
                  : 'Search posts, replies & files…'
            }
            maxLength={120}
          />
        </form>
      )}
      <div className="topbar-actions">
        <InboxIndicator href={link('inbox')} />
        {(feedView || view === 'people') && (
          <Button
            ref={searchToggle}
            className="mobile-search-toggle"
            variant="ghost"
            size="icon"
            aria-label={mobileSearchOpen ? 'Close search' : 'Open search'}
            aria-expanded={mobileSearchOpen}
            aria-controls="timeline-search"
            onClick={() => {
              setMobileSearchOpen(!mobileSearchOpen)
              if (!mobileSearchOpen) requestAnimationFrame(() => searchInput.current?.focus())
            }}
          >
            <Search size={18} aria-hidden="true" />
          </Button>
        )}
        <AccessGuide compact principal={principal} people={people} />
        <KeyboardTriage />
        {featurePreviewState(principal.featurePreviews)['command-palette'] && (
          <CommandPalette principal={principal} people={people} theme={theme} setTheme={setTheme} />
        )}
        <button
          type="button"
          className="icon-button"
          aria-label={theme === 'dark' ? 'Switch to light theme' : 'Switch to dark theme'}
          onClick={() => setTheme(theme === 'dark' ? 'light' : 'dark')}
        >
          {theme === 'dark' ? <Sun size={18} /> : <Moon size={18} />}
        </button>
      </div>
    </header>
  )
}

export function MobileNavigation({
  active,
  link,
  menu,
  setMenu,
  principal,
  setError,
}: {
  active: string
  link: typeof routes.view
  menu: boolean
  setMenu: (open: boolean) => void
  principal: Principal
  setError: (message: string) => void
}) {
  return (
    <>
      <nav className="mobile-nav" aria-label="Mobile navigation">
        {navigation
          .filter((n) => ['home', 'inbox', 'saved', 'people'].includes(n.id))
          .map((n) => (
            <a
              key={n.id}
              href={link(n.id)}
              className={active === n.id ? 'active' : ''}
              aria-current={active === n.id ? 'page' : undefined}
            >
              <n.icon size={18} />
              <span>{n.label}</span>
            </a>
          ))}
        <button
          type="button"
          aria-label="More navigation"
          aria-haspopup="dialog"
          aria-expanded={menu}
          onClick={() => setMenu(true)}
        >
          <MoreHorizontal size={18} />
          <span>More</span>
        </button>
      </nav>
      <Dialog open={menu} onClose={() => setMenu(false)} title="Your timeline">
        <nav className="side-nav" aria-label="All sections">
          {navigation.map((n) => (
            <a
              key={n.id}
              href={link(n.id)}
              className={active === n.id ? 'active' : ''}
              aria-current={active === n.id ? 'page' : undefined}
            >
              <n.icon size={18} />
              {n.label}
            </a>
          ))}
        </nav>
        {/* The sidebar's account menu, listed directly: one tap to Your profile. */}
        <NavUser principal={principal} onError={setError} inline />
      </Dialog>
    </>
  )
}

export function DeleteDialog({
  remove,
  setRemove,
  deleting,
  setDeleting,
  action,
  update,
  setNotice,
  dialogError,
}: {
  remove: TimelineEvent | null
  setRemove: Dispatch<SetStateAction<TimelineEvent | null>>
  deleting: string | null
  setDeleting: (id: string | null) => void
  action: (fn: () => Promise<void>) => Promise<void>
  update: (event: TimelineEvent) => void
  setNotice: (notice: string) => void
  dialogError: { id: string; message: string } | null
}) {
  return (
    <Dialog open={Boolean(remove)} onClose={() => setRemove(null)} title="Delete this post?">
      <p>
        The content will be removed from the timeline. Replies remain attached to its placeholder. This cannot be
        undone.
      </p>
      <div className="dialog-actions">
        <Button variant="outline" onClick={() => setRemove(null)}>
          Keep post
        </Button>
        <Button
          variant="danger"
          loading={deleting === remove?.id}
          disabled={Boolean(deleting)}
          onClick={async () => {
            if (deleting || !remove) return
            setDeleting(remove.id)
            try {
              await action(async () => {
                if (!remove) return
                await clientApi(`events/${remove.id}`, 'DELETE')
                if (remove.parentId) {
                  update(await clientApi<TimelineEvent>(`events/${remove.id}`))
                  setRemove((current) => (current?.id === remove.id ? null : current))
                  setNotice('Reply deleted.')
                  return
                }
                update({ ...remove, content: [], topics: [], deleted: true })
                setRemove((current) => (current?.id === remove.id ? null : current))
                setNotice('Post deleted.')
              })
            } finally {
              setDeleting(null)
            }
          }}
        >
          Delete post
        </Button>
      </div>
      {deleting && deleting !== remove?.id && <p role="status">A previous deletion is finishing.</p>}
      {dialogError && dialogError.id === remove?.id && dialogError.message && (
        <p className="form-error" role="alert">
          {dialogError.message}
        </p>
      )}
    </Dialog>
  )
}

export function LiveNotice({
  notice,
  mutedUndo,
  undoRef,
  muteContributor,
  setNotice,
  setMutedUndo,
}: {
  notice: string
  mutedUndo: Person | null
  undoRef: RefObject<HTMLButtonElement | null>
  muteContributor: (person: Person, active: boolean) => Promise<void>
  setNotice: (notice: string) => void
  setMutedUndo: (person: Person | null) => void
}) {
  return (
    <>
      {/* Always mounted, so screen readers announce each new notice; the toast below is its visual twin. */}
      <p className="visually-hidden" role="status">
        {notice}
      </p>
      {notice && (
        <div className="toast">
          <Check size={16} />
          <span>{notice}</span>
          {mutedUndo && (
            <Button ref={undoRef} size="sm" variant="ghost" onClick={() => void muteContributor(mutedUndo, false)}>
              Undo mute
            </Button>
          )}
          <button
            type="button"
            onClick={() => {
              setNotice('')
              setMutedUndo(null)
            }}
            aria-label="Dismiss status"
          >
            <X size={14} />
          </button>
        </div>
      )}
    </>
  )
}
