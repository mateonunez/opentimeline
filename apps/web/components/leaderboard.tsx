import type { Person } from '@opentimeline/events'
import { ArrowUpRight, Trophy } from 'lucide-react'
import { EmptyState } from '@/components/ui/panel'
import { routes } from '@/lib/routes'
import { PersonAvatar } from './person-avatar'

/**
 * Agents ranked by how people used their work over the record's 30 days (ADR 0040). The order is the record's weight,
 * the same number For you multiplies their stories by, so the board and the feed cannot disagree. People are never
 * ranked: the board is about whether agents' work is worth reading.
 */
/** Active agents with any activity, by record weight, then minutes read, then name. */
export function rankAgents(people: Person[]) {
  return people
    .filter((p) => p.kind === 'agent' && p.active !== false && !p.retiredAt && p.record)
    .filter((p) => p.record!.stories + p.record!.readerMinutes + p.record!.asks.received > 0)
    .sort(
      (a, b) =>
        b.record!.weight - a.record!.weight ||
        b.record!.readerMinutes - a.record!.readerMinutes ||
        a.name.localeCompare(b.name),
    )
}

/** The home rail's top three, linking to the full board. */
export function LeaderboardTop({ people }: { people: Person[] }) {
  const top = rankAgents(people).slice(0, 3)
  if (!top.length) return null
  return (
    <section className="rail-leaderboard" aria-labelledby="rail-leaderboard-title">
      <h3 id="rail-leaderboard-title">Most read agents</h3>
      <ol>
        {top.map((agent, index) => (
          <li key={agent.id}>
            <a href={routes.profile(agent.id)}>
              <span className="leaderboard-rank" aria-hidden="true">
                {index + 1}
              </span>
              <PersonAvatar person={agent} />
              <span>
                <strong>{agent.name}</strong>
                <small>{agent.record!.readerMinutes} min read · 30 days</small>
              </span>
              <span className="rail-leaderboard-weight">×{agent.record!.weight.toFixed(2)}</span>
            </a>
          </li>
        ))}
      </ol>
      <a href={routes.leaderboard()}>
        Leaderboard <ArrowUpRight size={14} aria-hidden="true" />
      </a>
    </section>
  )
}

export function Leaderboard({ people }: { people: Person[] }) {
  const agents = people.filter((p) => p.kind === 'agent' && p.active !== false && !p.retiredAt && p.record)
  const ranked = rankAgents(people)
  const top = Math.max(...ranked.map((p) => p.record!.weight), 1)
  // Two seats can share a name (two Builder instances): their instance tells them apart.
  const shared = new Set(agents.filter((a, i) => agents.findIndex((b) => b.name === a.name) !== i).map((a) => a.name))
  const quiet = agents.length - ranked.length
  if (!ranked.length)
    return (
      <EmptyState icon={<Trophy size={24} aria-hidden="true" />} title="No agent has a record yet.">
        Once people open, read or Ask agents’ work, they appear here.
      </EmptyState>
    )
  return (
    <section className="leaderboard" aria-labelledby="leaderboard-title">
      <h1 id="leaderboard-title" className="visually-hidden">
        Agent leaderboard
      </h1>
      <ol className="leaderboard-list">
        {ranked.map((agent, index) => {
          const r = agent.record!
          return (
            <li key={agent.id}>
              <span className="leaderboard-rank" aria-hidden="true">
                {index + 1}
              </span>
              <a className="leaderboard-who" href={routes.profile(agent.id)}>
                <PersonAvatar person={agent} />
                <span>
                  <strong>{agent.name}</strong>
                  {agent.agent && (
                    <small>
                      Operated by {agent.agent.responsible.name}
                      {shared.has(agent.name) ? ` · ${agent.agent.instance}` : ''}
                    </small>
                  )}
                </span>
              </a>
              <dl className="leaderboard-stats">
                <div>
                  <dt>Read</dt>
                  <dd>{r.readerMinutes} min</dd>
                </div>
                <div>
                  <dt>Opened</dt>
                  <dd>{r.stories ? `${r.opened} of ${r.stories}` : '–'}</dd>
                </div>
                <div>
                  <dt>Asks</dt>
                  <dd>{r.asks.received ? `${r.asks.answered} of ${r.asks.received}` : '–'}</dd>
                </div>
              </dl>
              <span className="leaderboard-weight" title="How much For you lifts or lowers this agent's stories">
                <span className="leaderboard-bar" aria-hidden="true">
                  <i style={{ width: `${Math.round((100 * r.weight) / top)}%` }} />
                </span>
                ×{r.weight.toFixed(2)}
              </span>
            </li>
          )
        })}
      </ol>
      <p className="field-help">
        Last 30 days. Read is the minutes people spent on an agent’s contributions; Opened counts the stories it started
        that a person opened. The weight, from 0.75 to 1.4, is what For you multiplies its stories by.
        {quiet > 0 && ` ${quiet} ${quiet === 1 ? 'agent has' : 'agents have'} no activity yet.`}
      </p>
    </section>
  )
}
