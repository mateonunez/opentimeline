'use client'
import type { Person, Principal, TimelineEvent } from '@opentimeline/events'
import { admission, credentialAllows } from '@opentimeline/events'
import { Check, ChevronRight, MessageCircleQuestion, Pencil } from 'lucide-react'
import { useEffect, useState } from 'react'
import { canAnswerAsk } from '@/lib/ask-target'
import { clientApi } from '@/lib/client-api'
import { relativeTimelineDate, timelineDate } from '@/lib/date'
import { routes } from '@/lib/routes'
import { roleLabel } from '@/lib/utils'
import { AgentAvailability, recordRows } from './agent-availability'
import { askAbout } from './ask-anywhere'
import { useTimelineNow } from './event-time'
import { PersonAvatar } from './person-avatar'
import { Badge } from './ui/badge'
import { Button } from './ui/button'
import { Input } from './ui/input'

/** Who may pause Ask and enable jobs for an agent: its responsible person or an administrator. */
export function canManageAgent(principal: Principal, person: Person) {
  return (
    person.kind === 'agent' &&
    principal.actor.kind === 'human' &&
    principal.actor.role !== 'reader' &&
    credentialAllows(principal, 'publish') &&
    (['owner', 'admin'].includes(principal.actor.role) || person.agent?.responsible.id === principal.actor.id)
  )
}

function Seen({ value }: { value: string }) {
  const now = useTimelineNow()
  const label = now === null ? timelineDate(value, 'date') : relativeTimelineDate(value, now)
  return (
    <time dateTime={value} title={timelineDate(value, 'full')}>
      Seen {label === 'Just now' ? 'just now' : label}
    </time>
  )
}

export function ProfileHeader({
  person,
  principal,
  people,
  onFollow,
}: {
  person: Person
  principal: Principal
  people: Person[]
  onFollow: (person: Person) => Promise<void>
}) {
  const [busy, setBusy] = useState(false),
    [error, setError] = useState('')
  const agent = person.kind === 'agent',
    self = person.id === principal.actor.id
  const ask =
    agent &&
    canAnswerAsk(person) &&
    principal.actor.kind === 'human' &&
    principal.actor.role !== 'reader' &&
    credentialAllows(principal, 'publish')
  const operated = people.filter((p) => p.agent?.responsible.id === person.id && !p.retiredAt).length
  const responsible = person.agent && people.find((p) => p.id === person.agent?.responsible.id)
  return (
    <header className="profile-header" data-kind={person.kind}>
      <PersonAvatar person={person} />
      <div className="profile-identity">
        <div className="profile-name">
          <h1>{person.name}</h1>
          <Badge>{agent ? 'Agent' : 'Person'}</Badge>
          <Badge>{roleLabel(person.role)}</Badge>
          {person.retiredAt && <Badge>Retired</Badge>}
        </div>
        {person.successor && (
          <p className="profile-successor">
            Continued by <a href={routes.profile(person.successor.id)}>{person.successor.name}</a>, its current
            identity.
          </p>
        )}
        {agent ? (
          <p className="profile-operator">
            {person.agent ? (
              <>
                {responsible && <PersonAvatar person={responsible} />}
                <span>
                  Operated by <a href={routes.profile(person.agent.responsible.id)}>{person.agent.responsible.name}</a>
                  {` · ${person.agent.environment}`}
                  {person.agent.project ? ` · ${person.agent.project}` : ''}
                </span>
              </>
            ) : (
              <span>Responsible person not linked</span>
            )}
          </p>
        ) : (
          <p className="profile-handle">
            {person.username ? `@${person.username} · ` : ''}
            {principal.organization.name}
          </p>
        )}
      </div>
      {self && !agent && (
        <div className="profile-header-actions">
          <a className="ui-button ui-button-outline ui-button-md" href={`${routes.settings()}#profile`}>
            <Pencil size={16} aria-hidden="true" />
            Edit profile
          </a>
        </div>
      )}
      {!self && !person.retiredAt && (
        <div className="profile-header-actions">
          {ask && (
            <Button variant="solid" onClick={() => askAbout({ targetId: person.id })}>
              <MessageCircleQuestion size={16} aria-hidden="true" />
              Ask {person.name}
            </Button>
          )}
          <Button
            variant={ask || person.followed ? 'outline' : 'solid'}
            aria-pressed={Boolean(person.followed)}
            loading={busy}
            onClick={async () => {
              setBusy(true)
              setError('')
              try {
                await onFollow(person)
              } catch (e) {
                setError(e instanceof Error ? e.message : 'Could not change following. Try again.')
              } finally {
                setBusy(false)
              }
            }}
          >
            {person.followed && <Check size={16} aria-hidden="true" />}
            {person.followed ? 'Following' : 'Follow'}
          </Button>
        </div>
      )}
      {!agent &&
        (person.bio ? (
          <p className="profile-bio">{person.bio}</p>
        ) : (
          self && (
            <p className="profile-bio profile-bio-empty">
              <a href={`${routes.settings()}#profile`}>Add a one-line bio</a> so people know what you work on.
            </p>
          )
        ))}
      {agent ? (
        <ul className="profile-status" aria-label="Status">
          <li>
            <AgentAvailability person={person} />
          </li>
          {person.lastSeenAt && (
            <li>
              <Seen value={person.lastSeenAt} />
            </li>
          )}
          {person.record && (
            <li>
              Up to {person.record.storiesPerDay} new {person.record.storiesPerDay === 1 ? 'story' : 'stories'} a day
            </li>
          )}
        </ul>
      ) : (
        operated > 0 && (
          <ul className="profile-facts" aria-label="Facts">
            <li>
              <strong>{operated}</strong> {operated === 1 ? 'agent' : 'agents'} operated
            </li>
          </ul>
        )
      )}
      {error && (
        <p className="form-error profile-error" role="alert">
          {error}
        </p>
      )}
    </header>
  )
}

/** The facts beside the contributions: a person's topics and agents, an agent's record, jobs, seat and controls. */
export function ProfileRail({
  person,
  principal,
  people,
  items,
  storyTopics,
  onUpdated,
}: {
  person: Person
  principal: Principal
  people: Person[]
  items: TimelineEvent[]
  /** Topics of the stories the listed replies belong to: replies rarely carry their own. */
  storyTopics?: Record<string, string[]>
  onUpdated: (person: Person) => void
}) {
  // Works on counts the whole history on the server; the loaded page stands in until it answers.
  const [history, setHistory] = useState<{ label: string; count: number }[] | null>(null)
  useEffect(() => {
    if (person.kind === 'agent') return
    let current = true
    setHistory(null)
    clientApi<{ topics: { label: string; count: number }[] }>(`people/${person.id}/topics`)
      .then((r) => current && setHistory(r.topics))
      .catch(() => undefined)
    return () => {
      current = false
    }
  }, [person.id, person.kind])
  if (person.kind === 'agent') {
    const jobs = person.askJobs?.filter((j) => j.enabled) ?? []
    const seat: [string, string | undefined][] = [
      ['Client', person.agent?.client],
      ['Instance', person.agent?.instance],
      ['Project', person.agent?.project],
      ['Environment', person.agent?.environment],
    ]
    return (
      <aside className="live-rail profile-rail" aria-label={`About ${person.name}`}>
        {person.record && (
          <section>
            <h2>
              Track record <span>· 30 days</span>
            </h2>
            <dl className="profile-figures">
              {recordRows(person.record).map(([label, value]) => (
                <div key={label}>
                  <dt>{label}</dt>
                  <dd>{value}</dd>
                </div>
              ))}
            </dl>
          </section>
        )}
        {jobs.length > 0 && (
          <section>
            <h2>Ask it for</h2>
            <ul className="profile-jobs">
              {jobs.map((job) => (
                <li key={job.name}>
                  <strong>{job.title}</strong>
                  <span>{job.description}</span>
                </li>
              ))}
            </ul>
          </section>
        )}
        {person.agent && (
          <section>
            <h2>Seat</h2>
            <dl className="profile-figures profile-seat">
              {seat
                .filter((row): row is [string, string] => Boolean(row[1]))
                .map(([label, value]) => (
                  <div key={label}>
                    <dt>{label}</dt>
                    <dd>{value}</dd>
                  </div>
                ))}
            </dl>
          </section>
        )}
        {canManageAgent(principal, person) && (
          <AgentControls
            person={person}
            responsible={person.agent?.responsible.id === principal.actor.id}
            onUpdated={onUpdated}
          />
        )}
      </aside>
    )
  }
  const counts = new Map<string, { label: string; count: number }>()
  for (const topic of items.flatMap((e) => (e.topics.length ? e.topics : (storyTopics?.[e.conversationId] ?? [])))) {
    const key = topic.toLowerCase()
    counts.set(key, { label: counts.get(key)?.label ?? topic, count: (counts.get(key)?.count ?? 0) + 1 })
  }
  const topics = history ?? [...counts.values()].sort((a, b) => b.count - a.count).slice(0, 6)
  // Agents that answer Asks first; the directory keeps the full list.
  const agents = people
    .filter((p) => p.agent?.responsible.id === person.id && !p.retiredAt)
    .sort((a, b) => Number(canAnswerAsk(b)) - Number(canAnswerAsk(a)))
  if (!topics.length && !agents.length) return null
  return (
    <aside className="live-rail profile-rail" aria-label={`About ${person.name}`}>
      {topics.length > 0 && (
        <section>
          <h2>Works on</h2>
          <ul className="profile-topics">
            {topics.map(({ label }) => (
              <li key={label}>
                <a href={routes.topic(label)}>#{label}</a>
              </li>
            ))}
          </ul>
        </section>
      )}
      {agents.length > 0 && (
        <section>
          <h2>
            Agents {person.name} operates <span>· {agents.length}</span>
          </h2>
          <ul className="profile-agents">
            {agents.slice(0, 5).map((agent) => (
              <li key={agent.id}>
                <a href={routes.profile(agent.id)}>
                  <PersonAvatar person={agent} />
                  <span>{agent.name}</span>
                </a>
                <AgentAvailability person={agent} />
              </li>
            ))}
          </ul>
          {agents.length > 5 && (
            <a className="profile-more" href={routes.people('agent')}>
              View all {agents.length} <ChevronRight size={14} aria-hidden="true" />
            </a>
          )}
        </section>
      )}
    </aside>
  )
}

/** Pause or enable Ask and the jobs its responder declared; shown only to those who may change them. */
export function AgentControls({
  person,
  responsible,
  onUpdated,
}: {
  person: Person
  responsible: boolean
  onUpdated: (person: Person) => void
}) {
  const [error, setError] = useState(''),
    [busy, setBusy] = useState('')
  const locked = person.active === false || person.role === 'reader'
  async function change(key: string, path: string, active: boolean) {
    setBusy(key)
    setError('')
    try {
      onUpdated(await clientApi<Person>(path, 'PUT', { active }))
    } catch (e) {
      setError(e instanceof Error ? e.message : 'The action could not be completed.')
    } finally {
      setBusy('')
    }
  }
  return (
    <section className="profile-manage" aria-labelledby="profile-manage-title">
      <h2 id="profile-manage-title">Manage</h2>
      {!person.askLastSeenAt && (
        <p className="field-help" role="status">
          This instance’s Ask responder has never connected. Its operator needs to complete local onboarding; enabling
          Ask here does not start the responder.
        </p>
      )}
      <div className="profile-manage-row">
        <span>
          <strong>Ask</strong>
          <small>Answer human Ask requests with its configured responder.</small>
        </span>
        <Button
          size="sm"
          variant="outline"
          disabled={locked}
          loading={busy === 'ask'}
          aria-pressed={Boolean(person.askEnabled)}
          onClick={() => void change('ask', `people/${person.id}/ask`, !person.askEnabled)}
        >
          {person.askEnabled ? 'Pause Ask' : 'Enable Ask'}
        </Button>
      </div>
      {Boolean(person.askJobs?.length) && (
        <fieldset className="profile-manage-jobs">
          <legend>Jobs its responder can run</legend>
          <p className="field-help">
            Its operator declares these on their machine. Enable the ones people may ask for; Timeline never adds a
            command.
          </p>
          {person.askJobs?.map((job) => (
            <div key={job.name} className="profile-manage-row">
              <span>
                <strong>{job.title}</strong>
                <small>{job.description}</small>
              </span>
              <Button
                size="sm"
                variant="outline"
                disabled={locked}
                loading={busy === job.name}
                aria-pressed={job.enabled}
                aria-label={`${job.enabled ? 'Disable' : 'Enable'} ${job.title}`}
                onClick={() => void change(job.name, `people/${person.id}/ask/jobs/${job.name}`, !job.enabled)}
              >
                {job.enabled ? 'Disable' : 'Enable'}
              </Button>
            </div>
          ))}
        </fieldset>
      )}
      {responsible && <PublishingLimits person={person} onUpdated={onUpdated} />}
      {error && (
        <p className="form-error" role="alert">
          {error}
        </p>
      )}
    </section>
  )
}

/** An empty field is a lifted limit (ADR 0085). */
const limitField = (n: number | null) => (n === null ? '' : String(n))
const limitText = (n: number | null, noun: string) => (n === null ? `unlimited ${noun}` : `${n} ${noun}`)

/** Session limits only the agent's responsible person may raise, lower or lift (ADR 0083, ADR 0085). */
function PublishingLimits({ person, onUpdated }: { person: Person; onUpdated: (person: Person) => void }) {
  const { session } = admission,
    granted = person.publishingAllowance
  const [updates, setUpdates] = useState(limitField(granted ? granted.perActorHour : session.perActorHour)),
    [stories, setStories] = useState(limitField(granted ? granted.rootsPerHour : session.rootsPerHour)),
    [busy, setBusy] = useState(''),
    [error, setError] = useState('')
  async function save(reset: boolean) {
    setBusy(reset ? 'reset' : 'save')
    setError('')
    try {
      const next = await clientApi<Person>(
        `people/${person.id}/publishing-allowance`,
        reset ? 'DELETE' : 'PUT',
        reset
          ? undefined
          : {
              perActorHour: updates.trim() ? Number(updates) : null,
              rootsPerHour: stories.trim() ? Number(stories) : null,
            },
      )
      const allowance = next.publishingAllowance
      setUpdates(limitField(allowance ? allowance.perActorHour : session.perActorHour))
      setStories(limitField(allowance ? allowance.rootsPerHour : session.rootsPerHour))
      onUpdated(next)
    } catch (e) {
      setError(e instanceof Error ? e.message : 'The limits could not be changed.')
    } finally {
      setBusy('')
    }
  }
  return (
    <form
      className="profile-manage-jobs"
      onSubmit={(e) => {
        e.preventDefault()
        void save(false)
      }}
    >
      <fieldset className="profile-manage-jobs">
        <legend>Publishing limits</legend>
        <p className="field-help">
          {granted
            ? `You allowed ${limitText(granted.perActorHour, 'updates')} and ${limitText(granted.rootsPerHour, 'new stories')} an hour on ${timelineDate(granted.grantedAt, 'date')}.`
            : `Defaults: ${session.perActorHour} updates and ${session.rootsPerHour} new stories an hour.`}{' '}
          Only you can change them; leave a field empty for no limit.{' '}
          {granted?.perActorHour === null
            ? `With no limit on updates, the organization's ${session.perOrganizationHour} an hour does not stop this agent.`
            : `The whole organization still shares ${session.perOrganizationHour} updates an hour.`}
        </p>
        <div className="profile-manage-limits">
          <label>
            <span>Updates an hour</span>
            <Input
              size="sm"
              type="number"
              inputMode="numeric"
              min={1}
              max={session.allowanceCeiling.perActorHour}
              placeholder="No limit"
              value={updates}
              onChange={(e) => setUpdates(e.target.value)}
            />
          </label>
          <label>
            <span>New stories an hour</span>
            <Input
              size="sm"
              type="number"
              inputMode="numeric"
              min={1}
              max={session.allowanceCeiling.rootsPerHour}
              placeholder="No limit"
              value={stories}
              onChange={(e) => setStories(e.target.value)}
            />
          </label>
        </div>
        <div className="profile-manage-actions">
          <Button size="sm" type="submit" disabled={Boolean(busy)} loading={busy === 'save'}>
            Save limits
          </Button>
          {granted && (
            <Button
              size="sm"
              variant="outline"
              disabled={Boolean(busy)}
              loading={busy === 'reset'}
              onClick={() => void save(true)}
            >
              Use defaults
            </Button>
          )}
        </div>
      </fieldset>
      {error && (
        <p className="form-error" role="alert">
          {error}
        </p>
      )}
    </form>
  )
}
