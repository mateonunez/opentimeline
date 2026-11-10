'use client'
import type { Principal } from '@opentimeline/events'
import { ChevronsUpDown, LogOut, Settings2, UserRound } from 'lucide-react'
import { routes } from '@/lib/routes'
import { roleLabel } from '@/lib/utils'
import { PersonAvatar } from './person-avatar'
import { ActionMenu } from './ui/action-menu'

async function signOut() {
  const response = await fetch('/api/session', { method: 'DELETE' })
  if (!response.ok) throw new Error('Could not sign out. Try again.')
  try {
    for (const key of Object.keys(sessionStorage))
      if (key.startsWith('timeline:draft:') || key.startsWith('timeline:search-position:'))
        sessionStorage.removeItem(key)
  } catch {
    // The browser session is already cleared; blocked draft storage must not stop sign-out.
  }
  const result = await response.json()
  location.assign(result.redirect ?? '/login')
}

/**
 * The signed-in account at the foot of the navigation: your profile, settings and sign-out. `inline` lists your
 * profile and sign-out directly (the phone's More sheet, whose nav already has Settings), so Your profile is one
 * tap there instead of a menu inside a sheet.
 */
export function NavUser({
  principal,
  onError,
  inline,
}: {
  principal: Principal
  onError: (message: string) => void
  inline?: boolean
}) {
  const leave = () =>
    void signOut().catch((e) => onError(e instanceof Error ? e.message : 'Could not sign out. Try again.'))
  if (inline)
    return (
      <nav className="side-nav nav-user nav-user-inline" aria-label="Your account">
        <a href={routes.profile('me')}>
          <PersonAvatar person={principal.actor} />
          <span className="nav-user-name">
            <strong>{principal.actor.name}</strong>
            <span>Your profile · {roleLabel(principal.actor.role)}</span>
          </span>
        </a>
        <button type="button" onClick={leave}>
          <LogOut size={18} aria-hidden="true" /> Sign out
        </button>
      </nav>
    )
  return (
    <ActionMenu
      className="nav-user"
      label="Your account"
      triggerContent={
        <>
          <PersonAvatar person={principal.actor} />
          <span className="nav-user-name">
            <strong>{principal.actor.name}</strong>
            <span>{roleLabel(principal.actor.role)}</span>
          </span>
          <ChevronsUpDown size={16} aria-hidden="true" />
        </>
      }
    >
      <a href={routes.profile('me')}>
        <UserRound size={16} aria-hidden="true" /> Your profile
      </a>
      <a href={routes.settings()}>
        <Settings2 size={16} aria-hidden="true" /> Settings
      </a>
      <button type="button" onClick={leave}>
        <LogOut size={16} aria-hidden="true" /> Sign out
      </button>
    </ActionMenu>
  )
}
