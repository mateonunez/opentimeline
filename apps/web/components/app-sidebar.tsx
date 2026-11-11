'use client'

import { credentialAllows, type Principal, type Space } from '@opentimeline/events'
import { Bell, Bookmark, ChevronRight, House, Layers3, Plus, Settings2, Users } from 'lucide-react'
import { type MouseEvent, useEffect, useId, useState } from 'react'
import { routes } from '@/lib/routes'
import { legacySidebarSpacesKey, sidebarSpacesCookie, sidebarSpacesSetCookie } from '@/lib/spaces'
import { Brand } from './brand'
import { NavUser } from './nav-user'
import { readable, SpaceMark } from './spaces'

/** How many spaces the sidebar lists before pointing to all of them. */
const sidebarSpaces = 6

export const navigation = [
  { id: 'home', label: 'Timeline', icon: House },
  { id: 'inbox', label: 'Following', icon: Bell },
  { id: 'saved', label: 'Saved', icon: Bookmark },
  { id: 'people', label: 'Folks', icon: Users },
  { id: 'spaces', label: 'Spaces', icon: Layers3 },
  { id: 'settings', label: 'Settings', icon: Settings2 },
] as const

/** The workspace navigation every desktop page shares: brand, sections, New post and the account menu. */
export function AppSidebar({
  principal,
  active,
  onCompose,
  onError,
  spaces = [],
  activeSpace,
  initialSpacesOpen = true,
}: {
  principal: Principal
  active?: string
  /** The spaces the viewer reads, listed under Spaces (ADR 0073). */
  spaces?: Space[]
  /** The slug of the space page being shown. */
  activeSpace?: string
  /** Whether the spaces list is open, from the viewer's cookie, so the first render already matches their choice. */
  initialSpacesOpen?: boolean
  /** Opens the composer in place; without it, New post goes to For you's composer. */
  onCompose?: (event: MouseEvent<HTMLAnchorElement>) => void
  onError: (message: string) => void
}) {
  const link = routes.view
  const canWrite = principal.actor.role !== 'reader' && credentialAllows(principal, 'publish')
  const shown = spaces.filter(readable)
  const listId = useId()
  // Only the chevron changes this; the server already rendered the viewer's choice. `animate` keeps the one-time
  // carry-over of an older stored choice instant, so only the viewer's own toggles slide.
  const [open, setOpen] = useState(initialSpacesOpen),
    [animate, setAnimate] = useState(false)
  useEffect(() => {
    if (document.cookie.split('; ').some((c) => c.startsWith(`${sidebarSpacesCookie}=`))) return
    try {
      const stored = localStorage.getItem(legacySidebarSpacesKey)
      if (!stored) return
      localStorage.removeItem(legacySidebarSpacesKey)
      // biome-ignore lint/suspicious/noDocumentCookie: non-sensitive SSR preference also supports browsers without Cookie Store
      document.cookie = sidebarSpacesSetCookie(stored !== 'collapsed')
      setOpen(stored !== 'collapsed')
    } catch {
      // Blocked storage has nothing to carry over.
    }
  }, [])
  const toggle = () => {
    setAnimate(true)
    setOpen(!open)
    // biome-ignore lint/suspicious/noDocumentCookie: non-sensitive SSR preference also supports browsers without Cookie Store
    document.cookie = sidebarSpacesSetCookie(!open)
  }
  return (
    <aside className="sidebar" aria-label="Workspace navigation">
      <Brand href={link('home')} />
      <div className="workspace-label">{principal.organization.name}</div>
      <nav className="side-nav" aria-label="Main navigation">
        {navigation.flatMap((n) => {
          const item = (
            <a
              key={n.id}
              href={link(n.id)}
              className={active === n.id ? 'active' : ''}
              aria-current={active === n.id ? 'page' : undefined}
            >
              <n.icon size={18} />
              {n.label}
            </a>
          )
          if (n.id !== 'spaces' || !shown.length) return [item]
          return [
            <div key={n.id} className="side-nav-row">
              {item}
              <button
                type="button"
                className="side-nav-toggle"
                aria-expanded={open}
                aria-controls={listId}
                aria-label="Your spaces"
                onClick={toggle}
              >
                <ChevronRight size={16} aria-hidden="true" />
              </button>
            </div>,
            <div
              key="spaces-list"
              id={listId}
              className={`side-spaces-panel${animate ? ' side-spaces-animate' : ''}`}
              data-open={open}
              inert={!open}
            >
              <ul className="side-spaces" aria-label="Your spaces">
                {shown.slice(0, sidebarSpaces).map((s) => (
                  <li key={s.id}>
                    <a
                      href={routes.space(s.slug)}
                      className={`side-space${activeSpace === s.slug ? ' active' : ''}`}
                      aria-current={activeSpace === s.slug ? 'page' : undefined}
                    >
                      <SpaceMark space={s} />
                      <span>{s.name}</span>
                    </a>
                  </li>
                ))}
                {shown.length > sidebarSpaces && (
                  <li>
                    <a href={link('spaces')} className="side-space side-spaces-all">
                      All spaces
                    </a>
                  </li>
                )}
              </ul>
            </div>,
          ]
        })}
      </nav>
      {canWrite && (
        <a
          className="ui-button ui-button-solid ui-button-lg sidebar-compose"
          href={`${link('home')}#compose-home`}
          onClick={onCompose}
        >
          <Plus size={18} />
          New post
        </a>
      )}
      <div className="side-bottom">
        <NavUser principal={principal} onError={onError} />
      </div>
    </aside>
  )
}
