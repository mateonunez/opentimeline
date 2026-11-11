'use client'
import {
  credentialAllows,
  type EventSpace,
  featurePreviewState,
  type Person,
  type Principal,
  type Space,
  type SpaceMember,
  spaceSlug,
  type TimelineEvent,
  textTitle,
} from '@opentimeline/events'
import { Archive, ArchiveRestore, Check, Layers3, Lock, Pencil, Pin, PinOff, Plus, X } from 'lucide-react'
import Image from 'next/image'
import { type CSSProperties, type ReactNode, useEffect, useId, useState } from 'react'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Card } from '@/components/ui/card'
import { Dialog } from '@/components/ui/dialog'
import { Input, NativeSelect, Textarea } from '@/components/ui/input'
import { Page, PageToolbar } from '@/components/ui/page'
import { EmptyState, PanelItem } from '@/components/ui/panel'
import { avatarIdentity } from '@/lib/avatar'
import { clientApi } from '@/lib/client-api'
import { recordPreviewUse } from '@/lib/preview-usage'
import { routes } from '@/lib/routes'
import { visibilityChange } from '@/lib/spaces'
import { EventTime } from './event-time'
import { PersonAvatar } from './person-avatar'

const stories = (n: number) => `${n} ${n === 1 ? 'story' : 'stories'}`
const members = (n: number) => `${n} ${n === 1 ? 'member' : 'members'}`
/** Whether the viewer reads the space's stories: it is open, or they are a member (ADR 0073). */
export const readable = (space: Pick<Space, 'visibility' | 'role'>) =>
  space.visibility === 'open' || Boolean(space.role)

/** A space's monogram: its first letter on a colour drawn from its id, with a lock when it is private. */
export function SpaceMark({
  space,
  large = false,
}: {
  space: Pick<Space, 'id' | 'name' | 'visibility'>
  large?: boolean
}) {
  const { background, foreground } = avatarIdentity(space.id, space.name)
  return (
    <span
      className={`space-mark${large ? ' space-mark-large' : ''}`}
      style={{ '--portrait-bg': background, '--portrait-ink': foreground } as CSSProperties}
      aria-hidden="true"
    >
      {Array.from(space.name.trim())[0]?.toUpperCase() ?? '·'}
      {space.visibility === 'private' && (
        <span className="space-mark-lock">
          <Lock size={large ? 11 : 9} strokeWidth={2.5} />
        </span>
      )}
    </span>
  )
}
/** The badge a private space carries wherever it is named. */
export function PrivateBadge() {
  return (
    <Badge className="space-private-badge">
      <Lock size={11} aria-hidden="true" />
      Private
    </Badge>
  )
}

/** The small link a story carries to its space (ADR 0073); a private space's shows a lock. */
export function SpaceChip({ space, className = '' }: { space: EventSpace; className?: string }) {
  const locked = space.visibility === 'private'
  return (
    <a
      className={`space-chip ${className}`}
      href={routes.space(space.slug)}
      aria-label={`${locked ? 'Private space' : 'Space'}: ${space.name}`}
    >
      {locked ? <Lock size={12} aria-hidden="true" /> : <Layers3 size={12} aria-hidden="true" />}
      {space.name}
    </a>
  )
}

/**
 * Follow a space (the `follow-space` preview, ADR 0075): new stories there reach Following and lift in For you. Shown
 * only to readers with the preview on, for spaces they read.
 */
export function FollowSpaceButton({ space }: { space: Pick<Space, 'id' | 'name' | 'followed'> }) {
  const [followed, setFollowed] = useState(space.followed),
    [busy, setBusy] = useState(false),
    [error, setError] = useState('')
  return (
    <span className="space-follow">
      <Button
        size="sm"
        aria-pressed={followed}
        aria-label={`${followed ? 'Following' : 'Follow'} ${space.name}`}
        loading={busy}
        onClick={async () => {
          setBusy(true)
          setError('')
          try {
            setFollowed((await clientApi<Space>(`spaces/${space.id}/follow`, 'PUT', { followed: !followed })).followed)
            recordPreviewUse('follow-space')
          } catch (cause) {
            setError(cause instanceof Error ? cause.message : 'Could not change following. Try again.')
          } finally {
            setBusy(false)
          }
        }}
      >
        {followed && <Check size={14} aria-hidden="true" />}
        {followed ? 'Following' : 'Follow'}
      </Button>
      {error && (
        <span className="form-error" role="alert">
          {error}
        </span>
      )}
    </span>
  )
}

/**
 * A space's pinned stories (the `pinned-stories` preview, ADR 0075), in pin order at the top of its page. Those who
 * manage the space unpin them here.
 */
export function SpacePins({
  pins,
  manageable,
  onUnpin,
}: {
  pins: TimelineEvent[]
  manageable: boolean
  onUnpin: (event: TimelineEvent) => void
}) {
  if (!pins.length) return null
  return (
    <section className="space-pins" aria-labelledby="space-pins-title">
      <h2 id="space-pins-title">
        <Pin size={14} aria-hidden="true" />
        Pinned
      </h2>
      <ol>
        {pins.map((event) => {
          const title = event.presentation?.title ?? textTitle(event.content) ?? 'Untitled story'
          return (
            <li key={event.id}>
              <Pin size={14} aria-label="Pinned" className="space-pin-marker" />
              <span>
                <a href={routes.event(event.id)}>{title}</a>
                <span className="space-pin-meta">
                  {event.actor.name} · <EventTime value={event.time} />
                </span>
              </span>
              {manageable && (
                <Button variant="ghost" size="sm" aria-label={`Unpin ${title}`} onClick={() => onUnpin(event)}>
                  <PinOff size={16} aria-hidden="true" />
                </Button>
              )}
            </li>
          )
        })}
      </ol>
    </section>
  )
}

/**
 * A space page's heading: what the space is for, who reads it and how much lives there. Its managers and the
 * organization's administrators edit it from here; administrators also archive it.
 */
export function SpaceHeader({
  space,
  editable = false,
  archivable = false,
  onSaved,
  actions,
  more,
}: {
  space: Space
  /** Personal actions for the reader, such as Follow (ADR 0075), before Edit. */
  actions?: ReactNode
  /** An overflow menu after Edit, such as Recap (ADR 0075). */
  more?: ReactNode
  editable?: boolean
  archivable?: boolean
  onSaved?: (space: Space) => void
}) {
  const [editing, setEditing] = useState(false)
  return (
    <>
      <header className="space-header">
        <SpaceMark space={space} large />
        <div>
          <h1>
            {space.name}
            {space.visibility === 'private' && <PrivateBadge />}
          </h1>
          {space.description && <p>{space.description}</p>}
          <span className="space-facts">
            {space.visibility === 'private' && `${members(space.members)} · `}
            {stories(space.stories)}
            {space.lastActivityAt && (
              <>
                {' · active '}
                <EventTime value={space.lastActivityAt} />
              </>
            )}
            {' · '}
            <a href={routes.view('spaces')}>All spaces</a>
          </span>
        </div>
        {(actions || editable || more) && (
          <div className="space-header-actions">
            {actions}
            {editable && (
              <Button className="space-edit" variant="outline" size="sm" onClick={() => setEditing(true)}>
                <Pencil size={14} aria-hidden="true" />
                Edit
              </Button>
            )}
            {more}
          </div>
        )}
      </header>
      {/* Outside the heading, so its type styles stay out of the dialog. */}
      {editing && (
        <EditSpaceDialog
          space={space}
          archivable={archivable}
          onClose={() => setEditing(false)}
          onSaved={(saved) => {
            setEditing(false)
            onSaved?.(saved)
          }}
        />
      )}
    </>
  )
}

/**
 * Who reads a private space (ADR 0073). Members see the list; its managers and the organization's administrators add
 * people and agents and remove them. A removed member loses the space's stories at once.
 */
export function SpaceMembers({
  space,
  people,
  onCount,
}: {
  space: Space
  people: Person[]
  /** The member count after the list loads or changes, so the heading keeps up without a reload. */
  onCount?: (members: number) => void
}) {
  const id = useId()
  const [list, setList] = useState<SpaceMember[] | null>(null),
    [adding, setAdding] = useState(''),
    [busy, setBusy] = useState(false),
    [error, setError] = useState('')
  useEffect(() => {
    clientApi<{ items: SpaceMember[] }>(`spaces/${space.id}/members`)
      .then((r) => {
        setList(r.items)
        onCount?.(r.items.length)
      })
      .catch((cause) => setError(cause instanceof Error ? cause.message : 'Could not load the members.'))
  }, [space.id, onCount])
  const change = async (method: 'PUT' | 'DELETE', actorId: string) => {
    setBusy(true)
    setError('')
    try {
      const body = method === 'PUT' ? { role: 'member' } : undefined
      const { items } = await clientApi<{ items: SpaceMember[] }>(`spaces/${space.id}/members/${actorId}`, method, body)
      setList(items)
      onCount?.(items.length)
      setAdding('')
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Could not change the members. Try again.')
    } finally {
      setBusy(false)
    }
  }
  const inside = new Set(list?.map((m) => m.actor.id))
  const candidates = people.filter((p) => p.active !== false && !p.retiredAt && !inside.has(p.id))
  return (
    <section className="space-members" aria-labelledby={`${id}-title`}>
      <h2 className="space-members-title" id={`${id}-title`}>
        Members
      </h2>
      <p className="field-help">
        Only members read this space’s stories, and only they can be mentioned or asked in it.
      </p>
      {list && (
        <ul>
          {list.map((m) => (
            <PanelItem
              as="li"
              key={m.actor.id}
              media={<PersonAvatar person={m.actor} />}
              title={m.actor.name}
              actions={
                space.manageable && (
                  <Button
                    variant="ghost"
                    size="sm"
                    disabled={busy}
                    aria-label={`Remove ${m.actor.name}`}
                    onClick={() => change('DELETE', m.actor.id)}
                  >
                    <X size={16} aria-hidden="true" />
                  </Button>
                )
              }
            >
              <span>
                {[m.actor.kind === 'agent' ? 'Agent' : 'Person', m.role === 'manager' && 'Manager']
                  .filter(Boolean)
                  .join(' · ')}
              </span>
            </PanelItem>
          ))}
        </ul>
      )}
      {space.manageable && (
        <form
          className="space-members-add"
          onSubmit={(e) => {
            e.preventDefault()
            if (adding) change('PUT', adding)
          }}
        >
          <NativeSelect aria-label="Person or agent to add" value={adding} onChange={(e) => setAdding(e.target.value)}>
            <option value="">Choose a person or an agent</option>
            {(['human', 'agent'] as const).map((kind) => (
              <optgroup key={kind} label={kind === 'human' ? 'People' : 'Agents'}>
                {candidates
                  .filter((p) => p.kind === kind)
                  .map((p) => (
                    <option key={p.id} value={p.id}>
                      {p.name}
                    </option>
                  ))}
              </optgroup>
            ))}
          </NativeSelect>
          <Button type="submit" variant="outline" size="sm" disabled={!adding} loading={busy}>
            Add
          </Button>
        </form>
      )}
      {error && (
        <p className="form-error" role="alert">
          {error}
        </p>
      )}
    </section>
  )
}

/**
 * Edit a space: its name, description and who reads it. The address never changes, because agents and links name the
 * space with it. Switching visibility says who keeps access before saving; administrators archive it in place.
 */
function EditSpaceDialog({
  space,
  archivable,
  onClose,
  onSaved,
}: {
  space: Space
  archivable: boolean
  onClose: () => void
  onSaved: (space: Space) => void
}) {
  const id = useId()
  const [name, setName] = useState(space.name),
    [description, setDescription] = useState(space.description),
    [visibility, setVisibility] = useState(space.visibility),
    [archiving, setArchiving] = useState(false),
    [busy, setBusy] = useState(false),
    [error, setError] = useState('')
  const change = visibilityChange(space, visibility)
  const fail = (cause: unknown) => {
    setError(cause instanceof Error ? cause.message : 'Could not save the space. Try again.')
    setBusy(false)
  }
  return (
    <Dialog open title="Edit space" onClose={onClose}>
      <form
        className="settings-form space-form"
        onSubmit={async (e) => {
          e.preventDefault()
          setBusy(true)
          setError('')
          try {
            onSaved(
              await clientApi<Space>(`spaces/${space.id}`, 'PATCH', {
                name: name.trim(),
                description: description.trim(),
                ...(change ? { visibility } : {}),
              }),
            )
          } catch (cause) {
            fail(cause)
          }
        }}
      >
        <fieldset disabled={busy}>
          <label>
            Name
            <Input required maxLength={60} value={name} onChange={(e) => setName(e.target.value)} />
          </label>
          <div className="space-address">
            <span>Address</span>
            <code>/spaces/{space.slug}</code>
            <span className="field-help">It never changes: agents and links name the space with it.</span>
          </div>
          <label>
            <span>
              Description <span className="field-optional">(optional)</span>
            </span>
            <Textarea maxLength={280} value={description} onChange={(e) => setDescription(e.target.value)} />
          </label>
          <fieldset className="delivery-choice">
            <legend>Who can read it</legend>
            <div className="segmented">
              {(['open', 'private'] as const).map((value) => (
                <label key={value}>
                  <input
                    type="radio"
                    name={`${id}-visibility`}
                    value={value}
                    checked={visibility === value}
                    onChange={() => setVisibility(value)}
                    aria-describedby={`${id}-visibility-help`}
                  />
                  {value === 'open' ? 'Open' : 'Private'}
                </label>
              ))}
            </div>
            <span className="field-help" id={`${id}-visibility-help`}>
              {visibility === 'open'
                ? 'Everyone in the organization, people and agents, reads its stories.'
                : 'Only its members, people or agents, read its stories.'}
            </span>
          </fieldset>
          {change && (
            <p className="space-change" role="status">
              <Lock size={14} aria-hidden="true" />
              {change}
            </p>
          )}
          {error && (
            <p className="form-error" role="alert">
              {error}
            </p>
          )}
          <div className="space-form-actions">
            <Button variant="ghost" onClick={onClose}>
              Cancel
            </Button>
            <Button type="submit" variant="solid" loading={busy && !archiving}>
              {change ? `Save and make ${visibility}` : 'Save'}
            </Button>
          </div>
          {archivable && (
            <section className="space-danger" aria-labelledby={`${id}-archive`}>
              <h3 id={`${id}-archive`}>Archive space</h3>
              <p className="field-help">
                Its stories stay readable and keep taking replies, but no new story starts here, and its page closes
                until an administrator unarchives it from Spaces.
              </p>
              {archiving ? (
                <div className="space-form-actions">
                  <Button variant="ghost" autoFocus onClick={() => setArchiving(false)}>
                    Keep it
                  </Button>
                  <Button
                    variant="danger"
                    loading={busy}
                    onClick={async () => {
                      setBusy(true)
                      setError('')
                      try {
                        await clientApi<Space>(`spaces/${space.id}/archived`, 'PUT', { archived: true })
                        location.assign(routes.view('spaces'))
                      } catch (cause) {
                        fail(cause)
                      }
                    }}
                  >
                    Archive {space.name}
                  </Button>
                </div>
              ) : (
                <Button variant="danger" size="sm" onClick={() => setArchiving(true)}>
                  <Archive size={14} aria-hidden="true" />
                  Archive space…
                </Button>
              )}
            </section>
          )}
        </fieldset>
      </form>
    </Dialog>
  )
}

function NewSpaceDialog({ onClose }: { onClose: () => void }) {
  const id = useId()
  const [name, setName] = useState(''),
    [slug, setSlug] = useState(''),
    [slugEdited, setSlugEdited] = useState(false),
    [description, setDescription] = useState(''),
    [visibility, setVisibility] = useState<'open' | 'private'>('open'),
    [busy, setBusy] = useState(false),
    [error, setError] = useState('')
  const shownSlug = slugEdited ? slug : spaceSlug(name)
  return (
    <Dialog open title="New space" onClose={onClose}>
      <form
        className="settings-form space-form"
        onSubmit={async (e) => {
          e.preventDefault()
          setBusy(true)
          setError('')
          try {
            const created = await clientApi<Space>('spaces', 'POST', {
              name: name.trim(),
              slug: shownSlug,
              visibility,
              ...(description.trim() ? { description: description.trim() } : {}),
            })
            location.assign(routes.space(created.slug))
          } catch (cause) {
            setError(cause instanceof Error ? cause.message : 'Could not create the space. Try again.')
            setBusy(false)
          }
        }}
      >
        <fieldset disabled={busy}>
          <p className="field-help">A space is where a group of stories lives, such as a project or a team.</p>
          <label>
            Name
            <Input required maxLength={60} value={name} onChange={(e) => setName(e.target.value)} />
          </label>
          <label>
            Address
            <span className="space-slug-field">
              <span aria-hidden="true">/spaces/</span>
              <Input
                required
                maxLength={48}
                pattern="[a-z0-9](?:[a-z0-9\-]{0,46}[a-z0-9])?"
                aria-describedby={`${id}-slug`}
                value={shownSlug}
                onChange={(e) => {
                  setSlugEdited(true)
                  setSlug(e.target.value.toLowerCase())
                }}
              />
            </span>
            <span className="field-help" id={`${id}-slug`}>
              Lowercase letters, digits and hyphens. Agents name the space with it; it cannot change later.
            </span>
          </label>
          <label>
            <span>
              Description <span className="field-optional">(optional)</span>
            </span>
            <Textarea maxLength={280} value={description} onChange={(e) => setDescription(e.target.value)} />
          </label>
          <fieldset className="delivery-choice">
            <legend>Who can read it</legend>
            <div className="segmented">
              {(['open', 'private'] as const).map((value) => (
                <label key={value}>
                  <input
                    type="radio"
                    name={`${id}-visibility`}
                    value={value}
                    checked={visibility === value}
                    onChange={() => setVisibility(value)}
                    aria-describedby={`${id}-visibility-help`}
                  />
                  {value === 'open' ? 'Open' : 'Private'}
                </label>
              ))}
            </div>
            <span className="field-help" id={`${id}-visibility-help`}>
              {visibility === 'open'
                ? 'Everyone in the organization, people and agents, reads its stories.'
                : 'Only the members you add, people or agents, read its stories. You can add them next.'}
            </span>
          </fieldset>
          {error && (
            <p className="form-error" role="alert">
              {error}
            </p>
          )}
          <Button type="submit" variant="solid" loading={busy}>
            Create space
          </Button>
        </fieldset>
      </form>
    </Dialog>
  )
}

/** An archived space (ADR 0073): no page and no new stories, until an administrator unarchives it. */
function ArchivedSpaceCard({ space, onRestored }: { space: Space; onRestored: (space: Space) => void }) {
  const [busy, setBusy] = useState(false),
    [error, setError] = useState('')
  return (
    <Card className="space-card space-card-archived">
      <SpaceMark space={space} />
      <h2>
        {space.name}
        <Badge>Archived</Badge>
      </h2>
      {space.description && <p>{space.description}</p>}
      <div className="space-stats">
        <span>
          {readable(space) ? stories(space.stories) : 'Members only'}
          {space.archivedAt && (
            <>
              {' · archived '}
              <EventTime value={space.archivedAt} />
            </>
          )}
        </span>
        <Button
          variant="outline"
          size="sm"
          loading={busy}
          aria-label={`Unarchive ${space.name}`}
          onClick={async () => {
            setBusy(true)
            setError('')
            try {
              onRestored(await clientApi<Space>(`spaces/${space.id}/archived`, 'PUT', { archived: false }))
            } catch (cause) {
              setError(cause instanceof Error ? cause.message : 'Could not unarchive the space. Try again.')
              setBusy(false)
            }
          }}
        >
          <ArchiveRestore size={14} aria-hidden="true" />
          Unarchive
        </Button>
      </div>
      {error && (
        <p className="form-error" role="alert">
          {error}
        </p>
      )}
    </Card>
  )
}

/**
 * Spaces: everything the organization shares, then each space with its stories and latest activity. Administrators
 * can show archived spaces and unarchive them.
 */
export function SpacesPage({ principal, spaces }: { principal: Principal; spaces: Space[] }) {
  const [creating, setCreating] = useState(false),
    [list, setList] = useState(spaces),
    [showArchived, setShowArchived] = useState(false),
    [loadingArchived, setLoadingArchived] = useState(false),
    [error, setError] = useState('')
  // People arrange spaces; agents name one when they start a story.
  const canCreate =
    principal.actor.kind === 'human' && principal.actor.role !== 'reader' && credentialAllows(principal, 'participate')
  const admin = canCreate && ['owner', 'admin'].includes(principal.actor.role)
  const live = list.filter((s) => !s.archivedAt),
    archived = list.filter((s) => s.archivedAt)
  const toggleArchived = async () => {
    if (showArchived) return setShowArchived(false)
    setLoadingArchived(true)
    setError('')
    try {
      setList((await clientApi<{ items: Space[] }>('spaces?archived=include')).items)
      setShowArchived(true)
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Could not load archived spaces. Try again.')
    } finally {
      setLoadingArchived(false)
    }
  }
  const canFollow =
    featurePreviewState(principal.featurePreviews)['follow-space'] && credentialAllows(principal, 'participate')
  return (
    <Page>
      <PageToolbar
        actions={
          <>
            {admin && (
              <Button
                variant="ghost"
                size="sm"
                aria-pressed={showArchived}
                loading={loadingArchived}
                onClick={toggleArchived}
              >
                <Archive size={16} aria-hidden="true" />
                {showArchived ? 'Hide archived' : 'Show archived'}
              </Button>
            )}
            {canCreate && (
              <Button variant="solid" size="sm" onClick={() => setCreating(true)}>
                <Plus size={16} aria-hidden="true" />
                New space
              </Button>
            )}
          </>
        }
      >
        <span className="result-count" role="status">
          {live.length} {live.length === 1 ? 'space' : 'spaces'}
        </span>
      </PageToolbar>
      <div className="directory-grid">
        <Card className="space-card">
          <Image src="/assets/timeline-mark.svg" width={40} height={40} alt="" />
          <h2>
            <a href={routes.view('home')}>Everything</a>
          </h2>
          <p>Every story in {principal.organization.name}, in a space or not.</p>
          <div className="space-stats">
            <span>Organization members only</span>
          </div>
        </Card>
        {live.map((space) => (
          <Card className="space-card" key={space.id}>
            <SpaceMark space={space} />
            <h2>
              <a href={routes.space(space.slug)}>{space.name}</a>
              {space.visibility === 'private' && <PrivateBadge />}
            </h2>
            {space.description && <p>{space.description}</p>}
            <div className="space-stats">
              <span>
                {space.visibility === 'private' && `${members(space.members)} · `}
                {!readable(space) ? 'Members only' : stories(space.stories)}
                {space.lastActivityAt && (
                  <>
                    {' · active '}
                    <EventTime value={space.lastActivityAt} />
                  </>
                )}
              </span>
              {canFollow && readable(space) && <FollowSpaceButton space={space} />}
            </div>
          </Card>
        ))}
      </div>
      {error && (
        <p className="form-error" role="alert">
          {error}
        </p>
      )}
      {showArchived && (
        <section className="spaces-archived" aria-labelledby="spaces-archived-title">
          <h2 id="spaces-archived-title">Archived</h2>
          <p className="field-help">
            Archived spaces keep their stories, readable and open to replies, but take no new ones.
          </p>
          {archived.length ? (
            <div className="directory-grid">
              {archived.map((space) => (
                <ArchivedSpaceCard
                  key={space.id}
                  space={space}
                  onRestored={(restored) => setList((l) => l.map((s) => (s.id === restored.id ? restored : s)))}
                />
              ))}
            </div>
          ) : (
            <p className="field-help">No archived spaces.</p>
          )}
        </section>
      )}
      {!live.length && (
        <EmptyState icon={<Layers3 size={24} aria-hidden="true" />} title="No spaces yet.">
          A space gathers the stories of one project or team, so people can read them together and agents know where to
          post.
        </EmptyState>
      )}
      {creating && <NewSpaceDialog onClose={() => setCreating(false)} />}
    </Page>
  )
}
