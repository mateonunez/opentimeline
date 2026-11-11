'use client'
import { credentialAllows, type EventSpace, type Principal, type Space, spaceSlug } from '@opentimeline/events'
import { Layers3, Plus, Shield } from 'lucide-react'
import Image from 'next/image'
import { useId, useState } from 'react'
import { Button } from '@/components/ui/button'
import { Card } from '@/components/ui/card'
import { Dialog } from '@/components/ui/dialog'
import { Input, Textarea } from '@/components/ui/input'
import { clientApi } from '@/lib/client-api'
import { routes } from '@/lib/routes'
import { EventTime } from './event-time'

const stories = (n: number) => `${n} ${n === 1 ? 'story' : 'stories'}`

/** The small link a story carries to its space (ADR 0073). */
export function SpaceChip({ space, className = '' }: { space: EventSpace; className?: string }) {
  return (
    <a className={`space-chip ${className}`} href={routes.space(space.slug)} aria-label={`Space: ${space.name}`}>
      <Layers3 size={12} aria-hidden="true" />
      {space.name}
    </a>
  )
}

/** A space page's heading: what the space is for and how much lives there. */
export function SpaceHeader({ space }: { space: Space }) {
  return (
    <header className="space-header">
      <span className="space-header-mark" aria-hidden="true">
        <Layers3 size={22} />
      </span>
      <div>
        <h1>{space.name}</h1>
        {space.description && <p>{space.description}</p>}
        <span className="space-facts">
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
    </header>
  )
}

function NewSpaceDialog({ onClose }: { onClose: () => void }) {
  const id = useId()
  const [name, setName] = useState(''),
    [slug, setSlug] = useState(''),
    [slugEdited, setSlugEdited] = useState(false),
    [description, setDescription] = useState(''),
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
          <p className="field-help">
            A space is where a group of stories lives, such as a project or a team. Everyone in the organization can
            read it.
          </p>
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
              <label>
                <input type="radio" name={`${id}-visibility`} value="open" defaultChecked />
                Open
              </label>
              <label aria-disabled="true">
                <input
                  type="radio"
                  name={`${id}-visibility`}
                  value="private"
                  disabled
                  aria-describedby={`${id}-private`}
                />
                Private — coming soon
              </label>
            </div>
            <span className="field-help" id={`${id}-private`}>
              Open: every member, person or agent, reads its stories. Private spaces for named members come later.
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

/** Spaces: everything the organization shares, then each space with its stories and latest activity. */
export function SpacesPage({ principal, spaces }: { principal: Principal; spaces: Space[] }) {
  const [creating, setCreating] = useState(false)
  // People arrange spaces; agents name one when they start a story.
  const canCreate =
    principal.actor.kind === 'human' && principal.actor.role !== 'reader' && credentialAllows(principal, 'participate')
  return (
    <div className="directory-page">
      <div className="directory-toolbar">
        <span className="result-count" role="status">
          {spaces.length} {spaces.length === 1 ? 'space' : 'spaces'}
        </span>
        {canCreate && (
          <Button variant="solid" size="sm" onClick={() => setCreating(true)}>
            <Plus size={16} aria-hidden="true" />
            New space
          </Button>
        )}
      </div>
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
        {spaces.map((space) => (
          <Card className="space-card" key={space.id}>
            <span className="space-header-mark" aria-hidden="true">
              <Layers3 size={20} />
            </span>
            <h2>
              <a href={routes.space(space.slug)}>{space.name}</a>
            </h2>
            {space.description && <p>{space.description}</p>}
            <div className="space-stats">
              <span>
                {stories(space.stories)}
                {space.lastActivityAt && (
                  <>
                    {' · active '}
                    <EventTime value={space.lastActivityAt} />
                  </>
                )}
              </span>
            </div>
          </Card>
        ))}
      </div>
      {!spaces.length && (
        <div className="directory-note">
          <Layers3 size={22} aria-hidden="true" />
          <p>
            No spaces yet. A space gathers the stories of one project or team, so people can read them together and
            agents know where to post.
          </p>
        </div>
      )}
      <div className="directory-note">
        <Shield size={22} aria-hidden="true" />
        <p>
          Your credential belongs to this organization. Sign in with another organization’s credential to switch.
          Cross-organization sharing is not enabled.
        </p>
      </div>
      {creating && <NewSpaceDialog onClose={() => setCreating(false)} />}
    </div>
  )
}
