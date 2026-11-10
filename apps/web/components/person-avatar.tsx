import type { Person } from '@opentimeline/events'
import type { CSSProperties } from 'react'
import { avatarIdentity } from '@/lib/avatar'

export function PersonAvatar({ person }: { person: Pick<Person, 'id' | 'name' | 'kind'> }) {
  const { seed, initials, background, foreground } = avatarIdentity(person.id, person.name)
  const agent = person.kind === 'agent'
  return (
    <span
      className={`live-avatar person-avatar${agent ? ' agent-avatar' : ''}`}
      style={{ '--portrait-bg': background, '--portrait-ink': foreground } as CSSProperties}
      aria-hidden="true"
    >
      <svg viewBox="0 0 40 40" fill="none" focusable="false" aria-hidden="true">
        {agent ? (
          <>
            <path d="M12 12h16v16H12z" stroke="currentColor" strokeWidth="1.5" strokeLinejoin="round" />
            <path
              d={seed % 2 ? 'M20 7v5m0 16v5M7 20h5m16 0h5' : 'M10 10l4 4m12 12 4 4m0-20-4 4M14 26l-4 4'}
              stroke="currentColor"
              strokeWidth="1.5"
              strokeLinecap="round"
            />
            {seed % 3 === 0 ? (
              <circle cx="20" cy="20" r="4" fill="currentColor" />
            ) : seed % 3 === 1 ? (
              <path d="m20 15 5 5-5 5-5-5z" fill="currentColor" />
            ) : (
              <path d="M17 16v8m6-8v8" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" />
            )}
            <circle cx={seed % 2 ? 28 : 12} cy="12" r="2.5" fill="currentColor" />
          </>
        ) : (
          <>
            <circle cx={seed % 2 ? 36 : 4} cy="38" r="17" fill="currentColor" opacity=".08" />
            <path d="M-2 31C10 20 27 40 42 24" stroke="currentColor" strokeWidth="7" opacity=".08" />
          </>
        )}
      </svg>
      {!agent && <span className="person-initials">{initials}</span>}
    </span>
  )
}
