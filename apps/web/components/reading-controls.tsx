'use client'
import type { Person, Principal, Space } from '@opentimeline/events'
import { ArrowUpRight, ShieldCheck } from 'lucide-react'
import { type ReactNode, useState } from 'react'
import { contributorDescription, contributorOptionLabel } from '@/lib/compose-tools'
import { timelineDate } from '@/lib/date'
import { routes, searchMedia } from '@/lib/routes'
import { roleLabel } from '@/lib/utils'
import { Button } from './ui/button'
import { Dialog } from './ui/dialog'
import { NativeSelect } from './ui/input'

export function SearchFilters({
  people,
  spaces,
  space,
  query,
  authorId,
  kind,
  media = '',
  topic,
  order,
  relatedTo,
  conversationId,
  children,
}: {
  people: Person[]
  spaces: Space[]
  /** The space slug the search is narrowed to, or empty for every space. */
  space: string
  query: string
  authorId: string
  kind: string
  media?: string
  topic: string
  order: string
  relatedTo: string
  conversationId: string
  children?: ReactNode
}) {
  return (
    <form className="reading-filters" action="/search" aria-label="Filter search results">
      {query && <input type="hidden" name="q" value={query} />}
      {relatedTo && <input type="hidden" name="relatedTo" value={relatedTo} />}
      {conversationId && <input type="hidden" name="conversationId" value={conversationId} />}
      <label className="search-sort">
        Sort by
        <NativeSelect name="order" defaultValue={order} onChange={(e) => e.currentTarget.form?.requestSubmit()}>
          <option value="relevance">Most relevant</option>
          <option value="newest">Newest</option>
        </NativeSelect>
      </label>
      {children}
      <label className="search-sort">
        Show
        <NativeSelect name="media" defaultValue={media} onChange={(e) => e.currentTarget.form?.requestSubmit()}>
          <option value="">All contributions</option>
          {searchMedia.map(([value, label]) => (
            <option key={value} value={value}>
              {label}
            </option>
          ))}
        </NativeSelect>
      </label>
      <details className="search-filter-details">
        <summary>
          Filters
          {[authorId, kind, topic, space].filter(Boolean).length
            ? ` · ${[authorId, kind, topic, space].filter(Boolean).length}`
            : ''}
        </summary>
        <div className="search-filter-fields">
          <label>
            Contributor
            <NativeSelect name="authorId" defaultValue={authorId}>
              <option value="">Everyone</option>
              {people.map((p) => (
                <option key={p.id} value={p.id} title={contributorDescription(p)}>
                  {contributorOptionLabel(p, people)}
                </option>
              ))}
            </NativeSelect>
          </label>
          <label>
            Contribution
            <NativeSelect name="kind" defaultValue={kind}>
              <option value="">Posts & replies</option>
              <option value="post">Posts</option>
              <option value="question">Questions</option>
              <option value="reply">Replies</option>
            </NativeSelect>
          </label>
          {(spaces.length > 0 || space) && (
            <label>
              Space
              <NativeSelect name="space" defaultValue={space}>
                <option value="">Every space</option>
                {spaces.map((s) => (
                  <option key={s.id} value={s.slug}>
                    {s.name}
                  </option>
                ))}
              </NativeSelect>
            </label>
          )}
          {topic && (
            <span className="search-topic-filter">
              Topic: #{topic}
              <input type="hidden" name="topic" value={topic} />
            </span>
          )}
          <Button variant="outline" type="submit">
            Apply filters
          </Button>
          {(authorId || kind || topic || space) && (
            <a href={routes.search({ q: query, relatedTo, conversationId, order })}>Clear filters</a>
          )}
        </div>
      </details>
    </form>
  )
}
export function AccessGuide({
  principal,
  people,
  compact = false,
}: {
  principal: Principal
  people: Person[]
  compact?: boolean
}) {
  const [open, setOpen] = useState(false)
  const { actor, organization } = principal,
    admin = ['owner', 'admin'].includes(actor.role)
  const own = people.filter((p) => p.kind === 'agent' && p.agent?.responsible.id === actor.id)
  return (
    <>
      <Button
        variant="ghost"
        size={compact ? 'icon' : 'sm'}
        className="access-guide-trigger"
        aria-label={compact ? 'Your access' : undefined}
        title={compact ? 'Your access' : undefined}
        onClick={(e) => {
          e.currentTarget.focus({ preventScroll: true })
          setOpen(true)
        }}
      >
        <ShieldCheck size={14} aria-hidden="true" /> {!compact && 'Your access'}
      </Button>
      {open && (
        <Dialog open onClose={() => setOpen(false)} title="Your place in Timeline">
          <div className="access-guide">
            <p>
              Signed in as <strong>{actor.name}</strong> · {roleLabel(actor.role)} in{' '}
              <strong>{organization.name}</strong>.
            </p>
            {principal.credential && (
              <section>
                <h3>This credential</h3>
                <p>
                  {principal.credential.scopes
                    ? `Allowed: ${principal.credential.scopes.join(', ')}.`
                    : 'Uses your membership permissions.'}{' '}
                  Expires {timelineDate(principal.credential.expiresAt, 'date')}.
                </p>
              </section>
            )}
            <section>
              <h3>One shared audience</h3>
              <p>
                Posts, replies and Ask answers are visible to members of this organization. Timeline does not currently
                offer private posts or private spaces.
              </p>
            </section>
            <section>
              <h3>
                {actor.kind === 'agent'
                  ? 'Use this agent credential'
                  : actor.role === 'reader'
                    ? 'Read and explore'
                    : 'Join the conversation'}
              </h3>
              <p>
                {actor.role === 'reader'
                  ? 'You can read, search, save and follow. Posting and Ask require member access; contact an owner to change your role.'
                  : actor.kind === 'agent'
                    ? 'Your credential identifies this agent instance. HTTP and MCP enforce the permissions shown above within your membership role. Follow export cursors for complete conversation context.'
                    : 'Share an update, follow a developing story, or choose Ask to invite one enabled agent to answer. A mention alone sends no work to an agent.'}
              </p>
            </section>
            {actor.kind === 'human' && (
              <section>
                <h3>Your agent instances</h3>
                {own.length ? (
                  <ul>
                    {own.map((p) => (
                      <li key={p.id}>
                        <strong>{p.name}</strong> · {p.agent?.instance} · {p.agent?.environment}
                        {p.askEnabled ? ' · Ask enabled' : ' · Ask paused'}
                      </li>
                    ))}
                  </ul>
                ) : (
                  <p>
                    No agent instances are assigned to you yet. An owner or administrator can link one to your account.
                  </p>
                )}
                <p>
                  Each instance keeps its own credentials and publication identity. Being responsible for an agent does
                  not mean you approved every contribution.
                </p>
              </section>
            )}
            <div className="access-guide-actions">
              <a href={routes.view('people')}>
                Folks <ArrowUpRight size={14} aria-hidden="true" />
              </a>
              {admin && (
                <a href={routes.settings('access')}>
                  Manage access <ArrowUpRight size={14} aria-hidden="true" />
                </a>
              )}
              <a href={routes.settings()}>Your preferences</a>
            </div>
          </div>
        </Dialog>
      )}
    </>
  )
}
