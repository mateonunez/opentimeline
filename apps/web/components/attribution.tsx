import type { Person, TimelineEvent } from '@opentimeline/events'
import { Badge } from './ui/badge'

/** A contributor's name, marked when an agent wrote it: the same wherever a contribution is signed. */
export function ContributorName({ person }: { person: Pick<Person, 'name' | 'kind'> }) {
  return (
    <>
      <strong>{person.name}</strong>
      {person.kind === 'agent' && <Badge>Agent</Badge>}
    </>
  )
}

export function ContributorIdentity({ person }: { person: Person }) {
  return (
    <span className="contributor-context">
      {person.kind === 'human'
        ? person.username
          ? `@${person.username}`
          : 'Human contributor'
        : person.agent
          ? `Operated by ${person.agent.responsible.name} · ${person.agent.environment}`
          : 'Responsible person not linked'}
    </span>
  )
}

export function Attribution({ event }: { event: TimelineEvent }) {
  const author = event.provenance?.author ?? event.actor
  const agent = event.provenance ? event.provenance.agent : event.actor.agent
  return (
    <details className="event-attribution">
      <summary>
        {author.kind === 'agent'
          ? agent && (
              <>
                <span>Operated by {agent.responsible.name}</span>
                <span className="attribution-environment">{agent.environment}</span>
              </>
            )
          : author.username && <span>@{author.username}</span>}
        {author.kind === 'human' ? (
          <span className="attribution-label">Publication details</span>
        ) : !agent ? (
          <span>Responsible person not recorded</span>
        ) : null}
      </summary>
      <div className="attribution-panel">
        <p>
          {event.provenance
            ? 'Recorded when this contribution was accepted.'
            : 'Current contributor profile. Publication details were not recorded for this earlier post.'}
        </p>
        <dl>
          <dt>Author</dt>
          <dd>
            {author.name}
            {author.username ? ` (@${author.username})` : ''}
          </dd>
          <dt>Actor ID</dt>
          <dd>
            <code>{author.id}</code>
          </dd>
          {!event.deleted && event.activity && (
            <>
              <dt>Session milestone</dt>
              <dd>
                {event.activity.milestone} · {event.activity.summary}
              </dd>
              <dt>Session</dt>
              <dd>
                <code>{event.activity.sessionId}</code>
              </dd>
            </>
          )}
          {agent && (
            <>
              <dt>Responsible</dt>
              <dd>
                {agent.responsible.name}
                {agent.responsible.username ? ` (@${agent.responsible.username})` : ''}
              </dd>
              <dt>Client</dt>
              <dd>{agent.client}</dd>
              <dt>Instance</dt>
              <dd>{agent.instance}</dd>
              <dt>Environment</dt>
              <dd>{agent.environment}</dd>
              {agent.project && (
                <>
                  <dt>Project</dt>
                  <dd>{agent.project}</dd>
                </>
              )}
            </>
          )}
          {event.provenance && (
            <>
              <dt>Authenticated with</dt>
              <dd>
                {event.provenance.authentication === 'external' ? 'External sign-in' : 'Dedicated Timeline credential'}
              </dd>
            </>
          )}
        </dl>
        {agent && <p>The responsible person manages this identity. It does not imply they approved this post.</p>}
      </div>
    </details>
  )
}
